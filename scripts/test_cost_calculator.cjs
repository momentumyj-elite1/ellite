'use strict';
// Run with: node scripts/test_cost_calculator.cjs
// Execute the calculator's inline browser script in a minimal select/event DOM fixture.
// No network access or packages required. It verifies actual rendered result HTML.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'cost-calculator.html'), 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(match => match[1]).find(js => js.includes('function isFirstPart('));
assert.ok(script, 'calculator script found');

class FixtureElement {
  constructor(id) {
    this.id = id;
    this.value = '';
    this._innerHTML = '';
    this.style = {};
    this.events = {};
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(markup) {
    this._innerHTML = markup;
    const opts = [...markup.matchAll(/<option value="([^"]*)"( selected)?>(.*?)<\/option>/g)];
    if (opts.length) this.value = (opts.find(opt => opt[2]) || opts[0])[1];
  }
  addEventListener(event, handler) { this.events[event] = handler; }
  dispatch(event) { this.events[event]?.({preventDefault() {}}); }
}

function loadAt(iso = '2027-01-01T11:01:00Z') {
  // 20:01 Friday in Seoul, independent of execution machine timezone.
  const ids = ['calc-day', 'calc-start', 'calc-stay', 'calc-people', 'calc-managers',
    'calc-result', 'calc-mgr-status', 'calc-mgr-reset', 'navDrawer'];
  const els = Object.fromEntries(ids.map(id => [id, new FixtureElement(id)]));
  const fixedMs = new Date(iso).getTime();
  class FixedDate extends Date { static now() { return fixedMs; } }
  vm.runInNewContext(script, {document: {getElementById: id => els[id]}, Date: FixedDate});
  return {
    els,
    set(id, value) { els[id].value = String(value); els[id].dispatch('change'); },
    get result() { return els['calc-result'].innerHTML; }
  };
}

let cases = 0;
function quote({day = 'fri', start = 21*60, stay = 1, guests = 2, managers, total, bottles, part, unavailable}) {
  const ui = loadAt();
  ui.set('calc-day', day);
  ui.set('calc-start', start);
  ui.set('calc-stay', stay);
  ui.set('calc-people', guests);
  if (managers !== undefined) ui.set('calc-managers', managers);
  const result = ui.result;
  if (unavailable) {
    assert.match(result, unavailable);
    assert.doesNotMatch(result, /최소 예상 금액|result-total/, 'no misleading quote');
  } else {
    const formatted = total.toLocaleString('en-US') + '원';
    assert.ok(result.includes('<div class="result-total"><span class="r-label">최소 예상 금액</span><span class="r-amount">' + formatted + '</span></div>'), formatted);
    assert.match(result, new RegExp(part + ' · ' + bottles + '병'));
    assert.match(result, /기본 룸 1개/);
  }
  cases++;
}

// Main-page quoted examples, bottle thresholds, and guest+manager limit.
quote({total:410000, bottles:1, part:'1부'});
quote({stay:2,total:670000,bottles:1,part:'1부'});
quote({guests:4,total:670000,bottles:1,part:'1부'});
quote({guests:5,total:900000,bottles:2,part:'1부'});
quote({stay:3,total:930000,bottles:1,part:'1부'});
quote({stay:4,total:1290000,bottles:2,part:'1부'});
quote({stay:7,total:2070000,bottles:2,part:'1부'});
quote({stay:8,total:2430000,bottles:3,part:'1부'});
quote({stay:8,guests:5,total:5650000,bottles:4,part:'1부'});
quote({guests:10,total:1550000,bottles:2,part:'1부'});
quote({guests:11,unavailable:/룸 구성 확인/});
quote({guests:10,managers:11,unavailable:/룸 구성 확인/});
quote({guests:1,managers:0,total:150000,bottles:1,part:'1부'});

// Exact 1부/2부 entry-time cutovers and overnight duration that doesn't change part.
quote({day:'fri',start:30,total:410000,bottles:1,part:'1부'});
quote({day:'fri',start:60,total:440000,bottles:1,part:'2부'});
quote({day:'mon',start:0,stay:2,total:670000,bottles:1,part:'1부'});
quote({day:'sat',start:23*60+30,stay:2,total:670000,bottles:1,part:'1부'});
quote({day:'sat',start:0,total:440000,bottles:1,part:'2부'});
quote({day:'sun',start:0,total:440000,bottles:1,part:'2부'});

// Sunday business day ends at Monday 15:00: exact-end allowed, overrun denied.
quote({day:'sun',start:14*60,total:440000,bottles:1,part:'2부'});
quote({day:'sun',start:14*60+30,unavailable:/마감 시간/});
quote({day:'sun',start:15*60,unavailable:/마감 시간/});
quote({day:'sun',start:15*60+30,unavailable:/마감 시간/});
quote({day:'sun',start:16*60+30,unavailable:/마감 시간/});
quote({day:'sun',start:13*60,stay:2,total:720000,bottles:1,part:'2부'});
quote({day:'sun',start:13*60,stay:3,unavailable:/마감 시간/});
quote({day:'mon',start:15*60,total:440000,bottles:1,part:'2부'});

// Defaults use next half-hour Seoul time, with business day matching the slot.
function defaults(iso, day, start) {
  const ui = loadAt(iso);
  assert.equal(ui.els['calc-day'].value, day);
  assert.equal(ui.els['calc-start'].value, String(start));
  assert.equal(ui.els['calc-people'].value, '2');
  assert.equal(ui.els['calc-stay'].value, '1');
  assert.equal(ui.els['calc-managers'].value, '2');
  assert.match(ui.els['calc-start'].innerHTML, /익일 00:00/);
  cases++;
}
defaults('2027-01-01T11:01:00Z','fri',20*60+30); // Friday 20:01 KST
defaults('2027-01-01T14:40:00Z','fri',0); // Friday 23:40 KST -> Saturday 00:00
defaults('2027-01-03T21:03:00Z','sun',6*60+30); // Monday 06:03 KST
defaults('2027-01-04T07:40:00Z','mon',17*60); // Monday 16:40 KST -> 17:00

// Manager count follows guests until manually overridden. Reset stays accessible.
{
  const ui = loadAt();
  ui.set('calc-people', 3);
  assert.equal(ui.els['calc-managers'].value, '3');
  ui.set('calc-managers', 2);
  ui.set('calc-people', 2);
  assert.equal(ui.els['calc-mgr-status'].style.display, '');
  ui.set('calc-people', 4);
  assert.equal(ui.els['calc-managers'].value, '2');
  ui.els['calc-mgr-reset'].dispatch('click');
  assert.equal(ui.els['calc-managers'].value, '4');
  ui.set('calc-people', 5);
  assert.equal(ui.els['calc-managers'].value, '5');
  assert.equal(ui.els['calc-mgr-status'].style.display, 'none');
  cases++;
}

console.log('PASS: ' + cases + ' calculator cases (actual inline script + select/event fixture)');
