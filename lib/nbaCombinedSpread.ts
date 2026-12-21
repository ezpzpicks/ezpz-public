// Work's December 21 spread decision replay. This policy deliberately emits no
// probabilities or grades. The published totals scorer does not use it.
export const NBA_COMBINED_SPREAD_POLICY = "nba-combined-spread-v2";
export type TeamGame = {
  gameId: string; date: string; season: number; homeId: string; awayId: string;
  neutral: boolean; homePoints: number; awayPoints: number;
};
export type Match = Pick<TeamGame, "date" | "season" | "homeId" | "awayId" | "neutral">;
export type Rating = { margin: number; homeGames: number; awayGames: number };
export type Availability = {
  pending: number; cleared: number; ruledOut: number;
  adjustedPending: number; adjustedCleared: number;
};
type Evidence = {
  quoteValid: boolean; homeHandicap: number; firstHomeHandicap: number;
  rating: Rating | null; reportsPaired: boolean; availability: Availability | null;
};
const validNumber = (n: number) => Number.isFinite(n);

export function selectNbaCombinedSpread(e: Evidence) {
  const pass = (branch: string) => ({ side: 0 as const, branch });
  if (!e.quoteValid) return pass("Invalid quote");
  const h = e.homeHandicap, first = e.firstHomeHandicap;
  if (!h || ![h, first].every(x => validNumber(x) && Math.abs(x) <= 38)) return pass("Invalid line");
  if (e.reportsPaired) {
    const a = e.availability;
    if (!a || ![a.pending, a.cleared, a.ruledOut, a.adjustedPending, a.adjustedCleared].every(validNumber))
      return pass("Unverified inputs");
    const d: 1 | -1 = a.pending > 0 ? 1 : -1;
    if (d*a.pending >= 10 && d*a.cleared >= 10 && d*a.ruledOut < 20
      && d*a.adjustedPending >= 20 && d*a.adjustedCleared >= 20 && d*(first-h) >= 0)
      return { side: d, branch: "Availability" as const };
  }
  const r = e.rating;
  if (!r || ![r.margin, r.homeGames, r.awayGames].every(validNumber)) return pass("Missing rating");
  if (Math.min(r.homeGames, r.awayGames) < 5) return pass("Warmup");
  const score = r.margin + 0.75*h, gap = r.margin + h;
  if (Math.abs(score) < 6 || score*gap <= 0) return pass("Pass");
  const side: 1 | -1 = score > 0 ? 1 : -1;
  return { side, branch: "Margin" as const, score, gap,
    adverseHomeFavoriteMove: side === 1 && h < 0 && h > first };
}

// Ridge makes the normal matrix positive definite even at the season opener.
// Use Cholesky to solve without an explicit inverse or a third-party dependency.
export function fitNbaCombinedRatings(date: string, season: number, teams: readonly string[], games: readonly TeamGame[]) {
  if (teams.length !== 30 || new Set(teams).size !== 30) throw new Error("Expected 30 unique NBA teams");
  const index = new Map(teams.map((id,i) => [id,i]));
  const dim = 61, court = 30, location = 31;
  const matrix = Array.from({length:dim}, (_,i) => Float64Array.from({length:dim}, (_,j) => i === j ? (i < location ? 8 : 24) : 0));
  const target = new Float64Array(dim), counts = new Uint32Array(30), seen = new Set<string>();
  const features = (g: Match): [number,number][] => {
    const h = index.get(g.homeId), a = index.get(g.awayId);
    if (h === undefined || a === undefined || h === a) throw new Error("Invalid NBA matchup identity");
    return g.neutral ? [[h,1],[a,-1]] : [[h,1],[a,-1],[court,1],[location+h,1],[location+a,1]];
  };
  for (const g of games) {
    if (g.season !== season || g.date >= date) continue;
    if (seen.has(g.gameId) || ![g.homePoints,g.awayPoints].every(x => Number.isInteger(x) && x > 0)
      || g.homePoints === g.awayPoints) throw new Error("Invalid or duplicate historical NBA result");
    const row = features(g);
    seen.add(g.gameId);
    counts[row[0][0]]++; counts[row[1][0]]++;
    for (const [i,s] of row) {
      target[i] += s*(g.homePoints-g.awayPoints);
      for (const [j,t] of row) matrix[i][j] += s*t;
    }
  }
  const c = Array.from({length:dim}, () => new Float64Array(dim));
  for (let i=0;i<dim;i++) for (let j=0;j<=i;j++) {
    let x=matrix[i][j];
    for (let k=0;k<j;k++) x-=c[i][k]*c[j][k];
    c[i][j] = i === j ? Math.sqrt(x) : x/c[j][j];
  }
  for (let i=0;i<dim;i++) {
    for (let j=0;j<i;j++) target[i]-=c[i][j]*target[j];
    target[i]/=c[i][i];
  }
  for (let i=dim-1;i>=0;i--) {
    for (let j=i+1;j<dim;j++) target[i]-=c[j][i]*target[j];
    target[i]/=c[i][i];
  }
  return (g: Match): Rating => {
    if (g.date !== date || g.season !== season) throw new Error("NBA model fit date or season mismatch");
    const row=features(g);
    return { margin:row.reduce((sum,[i,x])=>sum+x*target[i],0), homeGames:counts[row[0][0]], awayGames:counts[row[1][0]] };
  };
}
