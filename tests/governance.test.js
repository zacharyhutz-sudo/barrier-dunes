import test from 'node:test';
import assert from 'node:assert/strict';
import {calendar} from '../src/scripts/governance.js';
test('annual deadlines use earlier report date and outer limit',()=>{
 const report={kind:'Financial report',base:'2026-12-31',completed:'2027-01-02'};
 assert.deepEqual(calendar(report).map(x=>x.due),['2027-03-31','2027-01-23']);
 assert.equal(calendar({...report,completed:'2027-04-20'})[1].due,'2027-04-30');
});
test('director submission, renewal and continuing education use separate dates',()=>{
 const rows=calendar({kind:'Director',base:'2026-01-01',completed:'2026-03-01',year_end:'2026-12-31',hours:4});
 assert.deepEqual(rows.map(x=>x.due),['2026-04-01','2030-03-01','2026-12-31']);
 assert.equal(rows[2].status,'Hours logged');
});
