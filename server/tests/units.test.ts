import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { normalizePhone, plainStatus } from '../src/lib/domain.js';
import { parseSmsBody } from '../src/routes/sos.js';
import { canonicalJson } from '../src/services/meshService.js';
import { idLast4, parseVulnerabilities } from '../src/services/registryService.js';
import { classifyWithRules, jaccard } from '../src/services/triage.js';

describe('rule-based SOS triage (LLM fallback)', () => {
  it('classifies need and urgency from free text', () => {
    assert.deepEqual(
      (({ needCode, urgency }) => ({ needCode, urgency }))(classifyWithRules('My father is unconscious and not breathing properly')),
      { needCode: 'MEDICAL', urgency: 5 },
    );
    assert.equal(classifyWithRules('We are trapped on the roof, water rising').needCode, 'TRAPPED');
    assert.equal(classifyWithRules('We are trapped on the roof, water rising').urgency, 4);
    assert.equal(classifyWithRules('No drinking water or food since yesterday').needCode, 'FOOD_WATER');
    assert.equal(classifyWithRules('No drinking water or food since yesterday').urgency, 2);
    assert.equal(classifyWithRules('bachao, flood').needCode, 'RESCUE');
    assert.equal(classifyWithRules('5 people stuck on terrace').peopleCount, 5);
    assert.equal(classifyWithRules('', 'MEDICAL').needCode, 'MEDICAL');
  });

  it('measures text overlap for duplicate hints', () => {
    assert.ok(jaccard('old couple trapped water rising', 'elderly couple trapped, water rising fast') > 0.4);
    assert.ok(jaccard('fire in kitchen', 'baby needs milk') < 0.1);
  });
});

describe('SMS gateway parser', () => {
  it('parses the compact app format', () => {
    const p = parseSmsBody('ABHEDYA SOS id=3f1e2d4c-1111-4222-8333-444455556666 need=trapped loc=12.93,77.62 n=3 fam=1 msg=water at chest level');
    assert.equal(p.kind, 'SOS');
    assert.equal(p.id, '3f1e2d4c-1111-4222-8333-444455556666');
    assert.equal(p.need, 'TRAPPED');
    assert.deepEqual(p.location, { lat: 12.93, lng: 77.62 });
    assert.equal(p.people, 3);
    assert.equal(p.family, true);
    assert.equal(p.message, 'water at chest level');
  });
  it('handles plain SOS, SAFE and unknown texts', () => {
    assert.equal(parseSmsBody('sos help us').kind, 'SOS');
    assert.equal(parseSmsBody('sos help us').message, 'help us');
    assert.equal(parseSmsBody('SAFE').kind, 'SAFE');
    assert.equal(parseSmsBody('hello').kind, 'UNKNOWN');
  });
});

describe('registry helpers', () => {
  it('keeps only the last four digits of an ID', () => {
    assert.equal(idLast4('4512 7788 1234'), '1234');
    assert.equal(idLast4('12'), null);
    assert.equal(idLast4(undefined), null);
  });
  it('normalises vulnerability flags', () => {
    assert.deepEqual(parseVulnerabilities('elderly; Diabetic | wheelchair'), ['ELDERLY', 'DIABETES', 'MOBILITY']);
    assert.deepEqual(parseVulnerabilities(''), []);
  });
  it('normalises Indian phone numbers to E.164', () => {
    assert.equal(normalizePhone('98765 43210'), '+919876543210');
    assert.equal(normalizePhone('+91 98765-43210'), '+919876543210');
    assert.equal(normalizePhone('09876543210'), '+919876543210');
  });
});

describe('mesh signing input', () => {
  it('serialises payloads canonically regardless of key order', () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, 2], c: 'x' } }), canonicalJson({ a: { c: 'x', d: [1, 2] }, b: 1 }));
    assert.equal(canonicalJson({ a: undefined, b: 2 }), '{"b":2}');
  });
});

describe('plain-language status', () => {
  it('never mentions coordinates and names the shelter', () => {
    assert.equal(plainStatus('IN_SHELTER', 'Shelter B'), 'Safe at a shelter (Shelter B)');
    assert.equal(plainStatus('RESCUE_ASSIGNED'), 'A rescue team is on the way');
  });
});
