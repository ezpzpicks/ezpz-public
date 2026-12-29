const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename);
const {completedBasketballProjection:select}=require('../lib/completedProjectionDisplay.ts');
const original=require('./fixtures/ncaam-miami-alabama-espn-display.json');
const iso=n=>new Date(n).toISOString();
function capture(tipText, lead){
 const f=structuredClone(original),t=f.market_tracking, tip=Date.parse(tipText), quote=tip-lead;
 f.tipoff=iso(tip); t.source=f.market.source='ScoresAndOdds'; t.baseline_captured_at=iso(quote-60000);
 t.decision_as_of=f.market.as_of=iso(quote); t.published_at=f.lockedAt=iso(quote+1000); t.final_pregame=true;
 return [f,{'Game ID':f.gameId,'Game Time':f.tipoff,'Away Team':f.away_team,'Home Team':f.home_team}];
}
test('completed basketball display preserves historical window and accepts prospective T-30 only from a saved final receipt',()=>{
 const [old,oldGame]=capture('2026-12-28T23:00:00Z',20*60000);
 assert.equal(select([old],oldGame,'NCAAM').saved,old);
 const [oldEarly,oldEarlyGame]=capture('2026-12-28T23:00:00Z',25*60000);
 assert.equal(select([oldEarly],oldEarlyGame,'NCAAM'),undefined);
 const [early,earlyGame]=capture('2026-12-30T00:00:00Z',30*60000);
 assert.equal(select([early],earlyGame,'NCAAM').saved,early);
 assert.match(select([early],earlyGame,'NCAAM').label,/Frozen pregame/);
 const [before,beforeGame]=capture('2026-12-30T00:00:00Z',30*60000+1);
 assert.equal(select([before],beforeGame,'NCAAM'),undefined);
 const [late,lateGame]=capture('2026-12-30T00:00:00Z',9*60000);
 assert.equal(select([late],lateGame,'NCAAM'),undefined);
 const invalid=structuredClone(early); invalid.market_tracking.baseline_captured_at=iso(Date.parse(invalid.market_tracking.decision_as_of)+500);
 assert.equal(select([invalid],earlyGame,'NCAAM'),undefined);
});
