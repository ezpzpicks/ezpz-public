import { createHash } from "node:crypto";

const repo = "ezpzpicks/ezpz-public";
const workflow = ".github/workflows/official-work-public-witness.yml";

export function witnessName(event, pick) {
  const exact = [pick.id, pick.gameTime, pick.receipt, pick.book, pick.basis, pick.side, pick.line,
    pick.sourceUrl, pick.approvedAt, pick.decisionSource, event.observedAt];
  return "official-public-read-" + createHash("sha256").update(JSON.stringify(exact)).digest("hex");
}

export async function recoverWitness(event, pick, request = fetch) {
  if (!/^[1-9]\d*$/.test(event.witnessRun)) throw Error("Invalid witness run");
  const base = "https://api.github.com/repos/"+repo+"/actions/runs/"+event.witnessRun;
  async function get(url) {
    const headers = { Accept: "application/vnd.github+json" };
    if (process.env.GITHUB_TOKEN) headers.Authorization = "Bearer "+process.env.GITHUB_TOKEN;
    const res = await request(url,{headers,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
    if (!res.ok) throw Error("Cannot verify GitHub production witness");
    return res.json();
  }
  const run = await get(base);
  if (String(run.id)!==event.witnessRun || run.repository?.full_name!==repo || run.head_repository?.full_name!==repo ||
      run.path!==workflow || run.head_branch!=="main" || run.event!=="workflow_dispatch" || run.conclusion!=="success" ||
      run.run_attempt!==1) throw Error("Witness requires a successful first run of the trusted main workflow");
  const observed = Date.parse(event.observedAt);
  if (!(Date.parse(run.run_started_at)<=observed && observed<Date.parse(run.updated_at)+1000)) throw Error("Observation outside witness run");
  const artifacts = await get(base+"/artifacts");
  if (artifacts.total_count!==1 || artifacts.artifacts?.length!==1 || artifacts.artifacts[0].expired ||
      artifacts.artifacts[0].name!==witnessName(event,pick)) throw Error("No matching immutable production witness");
}
