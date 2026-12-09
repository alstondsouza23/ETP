import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { makeApi, startTestServer, type TestServer } from './helpers.js';

describe('Citizen OTP authentication and self-registration', () => {
  let srv: TestServer;
  let api: ReturnType<typeof makeApi>;
  const phone = '+919988776655';
  let devOtp = '';
  let accessToken = '';
  let refreshToken = '';

  before(async () => {
    srv = await startTestServer();
    api = makeApi(srv.baseUrl);
  });
  after(async () => srv.close());

  it('issues an OTP (dev provider returns it) and rate-limits re-requests', async () => {
    const r = await api('POST', '/api/auth/otp/request', { body: { phoneNumber: phone } });
    assert.equal(r.status, 200);
    assert.equal(r.body.devMockOTP.length, 6);
    assert.equal(r.body.inRegistry, false);
    assert.equal(r.body.hasUnclaimedRegistry, false);
    assert.equal(r.body.hasExistingAccount, false);
    devOtp = r.body.devMockOTP;
    const again = await api('POST', '/api/auth/otp/request', { body: { phoneNumber: phone } });
    assert.equal(again.status, 429);
  });

  it('rejects a wrong code and validation errors', async () => {
    const wrong = devOtp === '000000' ? '111111' : '000000';
    assert.equal((await api('POST', '/api/auth/otp/verify', { body: { phoneNumber: phone, code: wrong } })).status, 400);
    assert.equal((await api('POST', '/api/auth/otp/verify', { body: { phoneNumber: phone, code: '12' } })).status, 400);
    assert.equal((await api('POST', '/api/auth/otp/request', { body: {} })).status, 400);
  });

  it('verifies the OTP and issues tokens; the code cannot be reused', async () => {
    const r = await api('POST', '/api/auth/otp/verify', { body: { phoneNumber: phone, code: devOtp } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.accessToken && r.body.refreshToken);
    assert.equal(r.body.user.isProfileComplete, false);
    assert.equal(r.body.claimedFromRegistry, false);
    assert.equal(r.body.newlyClaimed, false);
    assert.equal(r.body.onboardingStatus, 'NEEDS_PROFILE');
    accessToken = r.body.accessToken;
    refreshToken = r.body.refreshToken;
    assert.equal((await api('POST', '/api/auth/otp/verify', { body: { phoneNumber: phone, code: devOtp } })).status, 400);
  });

  it('GET /api/auth/me requires a token', async () => {
    assert.equal((await api('GET', '/api/auth/me')).status, 401);
    const r = await api('GET', '/api/auth/me', { token: accessToken });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.phoneNumber, phone);
  });

  it('saves the profile with an emergency contact', async () => {
    const r = await api('PUT', '/api/auth/profile', {
      token: accessToken,
      body: {
        fullName: 'Meena Iyer',
        age: 41,
        gender: 'female',
        preferredLanguage: 'Tamil',
        emergencyContact: { name: 'Ravi Iyer', phone: '9123456780', relation: 'Brother' },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.isProfileComplete, true);
    assert.equal(r.body.user.profile.emergencyContact.phone, '+919123456780');
  });

  it('self-registers a household into the Person Registry with zone matching', async () => {
    const r = await api('POST', '/api/auth/household', {
      token: accessToken,
      body: {
        addressLine1: '12, 2nd Main, Ejipura',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        pinCode: '560047',
        location: { lat: 12.9465, lng: 77.633 },
        members: [
          { fullName: 'Meena Iyer', relationship: 'Self', age: 41 },
          { fullName: 'Lalitha Iyer', relationship: 'Mother', age: 72, vulnerabilities: ['ELDERLY', 'DIABETES'] },
          { fullName: 'Kavya Iyer', relationship: 'Daughter', age: 9, hasSpecialNeeds: true },
        ],
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const hh = r.body.user.household;
    assert.equal(r.body.user.isHouseholdComplete, true);
    assert.equal(hh.totalMembers, 3);
    assert.equal(hh.source, 'SELF_REPORTED');
    assert.match(hh.householdCode, /^SR-/);
    assert.deepEqual(hh.zones.map((z: any) => z.name), ['Ejipura Low-lying Flood Zone']);
    assert.ok(r.body.user.personId);
    assert.deepEqual(hh.members.find((m: any) => m.fullName === 'Kavya Iyer').vulnerabilities, ['DISABILITY']);

    // Household status for the home screen
    const me = await api('GET', '/api/me/status', { token: accessToken });
    assert.equal(me.body.linked, true);
    assert.equal(me.body.household.length, 3);
    assert.equal(me.body.shelters.length, 3);
  });

  it('rotates refresh tokens and revokes the old one; logout revokes all', async () => {
    const r = await api('POST', '/api/auth/refresh', { body: { refreshToken } });
    assert.equal(r.status, 200);
    assert.notEqual(r.body.refreshToken, refreshToken);
    assert.equal((await api('POST', '/api/auth/refresh', { body: { refreshToken } })).status, 401);
    const out = await api('POST', '/api/auth/logout', { token: r.body.accessToken, body: { refreshToken: r.body.refreshToken } });
    assert.equal(out.status, 200);
    assert.equal((await api('POST', '/api/auth/refresh', { body: { refreshToken: r.body.refreshToken } })).status, 401);
  });

  it('staff tokens cannot be used as citizen tokens and vice versa', async () => {
    const staff = await api('POST', '/api/staff/login', { body: { username: 'shelter', password: 'shelter123' } });
    assert.equal((await api('GET', '/api/auth/me', { token: staff.body.token })).status, 401);
    assert.equal((await api('GET', '/api/shelters', { token: accessToken })).status, 401);
  });
});
