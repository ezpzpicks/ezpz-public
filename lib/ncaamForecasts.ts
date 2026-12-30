import { readTursoDatasetByDateKeys, runTursoSql } from "./tursoStore";
import { attachNcaamMatchupGrades, NCAAM_MATCHUP_GRADE_TAB } from "./ncaamMatchupGrades";
import { attachNcaamSpreadGrades, NCAAM_SPREAD_GRADE_TAB } from "./ncaamSpreadGrades";
import { NCAAM_TRACKING_FORECAST_TAB } from "./ncaamMarketTrackingPolicy";
import { readNcaamTrackingActivation, readNcaamTrackingLatestRows } from "./ncaamMarketTrackingStore";
import { mergeNcaamTrackingForecasts } from "./ncaamMarketTracking";
import { FIXTURE_REVISION, fixtureForecastMatches } from "./ncaamFixtureIdentity";

export const NCAAM_FORECAST_TAB = "ncaam_model_forecasts";
const decode = (rows: Record<string, string>[]) => rows.map(row => JSON.parse(row["Details JSON"]));
export async function readNcaamForecasts(date: string) {
  return (await readNcaamForecastBundle(date)).forecasts;
}
export async function readNcaamForecastBundle(date: string) {
  const [forecasts, grades, spreads, updates, activation, schedule] = await Promise.all([
    readTursoDatasetByDateKeys("NCAAM", NCAAM_FORECAST_TAB, [date]),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_MATCHUP_GRADE_TAB, [date]),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_SPREAD_GRADE_TAB, [date]),
    readNcaamTrackingLatestRows(date),
    readNcaamTrackingActivation(),
    readTursoDatasetByDateKeys("NCAAM","schedule",[date]),
  ]);
  const revisions=new Map(schedule.filter(g=>g[FIXTURE_REVISION]).map(g=>[g["Game ID"],g]));
  const current=(f:Record<string,any>)=>!revisions.has(f.gameId)||fixtureForecastMatches(revisions.get(f.gameId)!,f);
  const baseline=attachNcaamSpreadGrades(attachNcaamMatchupGrades(decode(forecasts).filter(current),grades),spreads);
  return {baseline,forecasts:mergeNcaamTrackingForecasts(baseline,decode(updates).filter(current),activation,Date.now()),activation};
}
/** One-time season rollup seed; ordinary reads use the saved analysis state. */
export async function readNcaamForecastHistory(date: string) {
  const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 7 ? 1 : 0);
  const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
  const [result, activation] = await Promise.all([runTursoSql([`SELECT dataset,payload_json FROM dataset_rows WHERE sport='NCAAM' AND (dataset IN ('${NCAAM_FORECAST_TAB}','${NCAAM_MATCHUP_GRADE_TAB}','${NCAAM_SPREAD_GRADE_TAB}') OR (dataset='schedule' AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')<>'')) AND date_key>=${q(`${year}-07-01`)} AND date_key<=${q(date)}`]), readNcaamTrackingActivation()]);
  const forecasts = result[0].filter(row => row.dataset === NCAAM_FORECAST_TAB).map(row => JSON.parse(row.payload_json));
  const grades = result[0].filter(row => row.dataset === NCAAM_MATCHUP_GRADE_TAB).map(row => JSON.parse(row.payload_json));
  const spreads = result[0].filter(row => row.dataset === NCAAM_SPREAD_GRADE_TAB).map(row => JSON.parse(row.payload_json));
  const revisions=new Map(result[0].filter(row=>row.dataset==="schedule").map(row=>JSON.parse(row.payload_json)).map(g=>[g["Game ID"],g]));
  const current=decode(forecasts).filter(f=>!revisions.has(f.gameId)||fixtureForecastMatches(revisions.get(f.gameId)!,f));
  const baseline=attachNcaamSpreadGrades(attachNcaamMatchupGrades(current,grades),spreads);
  return mergeNcaamTrackingForecasts(baseline,[],activation,Date.now());
}
