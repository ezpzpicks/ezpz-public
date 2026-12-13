import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {editorialRecords} from "../lib/editorialPropRecords.ts";
import {isNbaWorkSelection,supersededNbaFinding} from "../lib/nbaWorkSelections.ts";
const ledger=JSON.parse(readFileSync(new URL("../data/nba-prop-editorial.json",import.meta.url)));
const records=editorialRecords("NBA",ledger.filter(x=>x.kind==="finding" && x.date==="2026-12-13").map(f=>({...f,start:f.tip})),
  ledger.filter(x=>x.kind==="market"),[],[]);
test("only selected pinned receipts get Work summaries; historical original survives",()=>{
  const selected=records.filter(isNbaWorkSelection);
  assert.equal(selected.length,6);
  for(const [id,market,line,side] of [["1631095","Points",13.5,"Over"],["1629636","Assists",6.5,"Over"],["1643411","Assists",7.5,"Under"]]){
    const row=selected.find(r=>r.playerId===id);
    assert.deepEqual([row.market,row.quote.thesis,row.quote.threshold,row.status],[market,side,line,"Pending"]);
    assert.equal(isNbaWorkSelection({...row,eventId:"0022600000"}),false);
    assert.equal(isNbaWorkSelection({...row,quote:{...row.quote,receipt:"other-receipt"}}),false);
  }
  const old=supersededNbaFinding(records);
  assert.equal(old.quote.receipt,"reported-8d014639a6186ab6c4476797");
  assert.equal(old.quote.threshold,22.5);
  assert.equal(isNbaWorkSelection(old),false);
  assert.equal(supersededNbaFinding(records.filter(r=>r.playerId!=="1631095")),undefined);
  assert.equal(supersededNbaFinding(records.map(r=>r===old?{...r,start:"2026-12-13T20:00:00Z"}:r)),undefined);
  assert.equal(supersededNbaFinding(records.map(r=>r===old?{...r,market:"Assists"}:r)),undefined);
});
