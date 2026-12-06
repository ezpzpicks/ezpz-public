const {test} = require('node:test');
const assert = require('node:assert/strict');
const {ncaamFlipGrade: grade} = require('../lib/ncaamFlipGrade.ts');

test('both directions, exact thresholds and zero tolerance', () => {
  for (const sign of [-1,1]) {
    assert.equal(grade('Spread',sign,-2*sign,10).grade,'A');
    assert.equal(grade('Spread',sign,-1.9999*sign,10).grade,'B');
    assert.equal(grade('Spread',sign,-1.01e-8*sign,10).grade,'B');
    for (const edge of [0,sign,sign*1e-8,-sign*1e-8])
      assert.equal(grade('Spread',sign,edge,0),null);
    assert.equal(grade('Spread',0.99999*sign,-9*sign,0),null);
    assert.equal(grade('Total',sign,-2*sign,9.5*sign).change,3);
    assert.equal(grade('Total',sign,-2*sign,10*sign),null);
  }
  assert.equal(grade('Total',1,-2,NaN),null);
});
