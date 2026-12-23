import test from 'node:test';
import assert from 'node:assert/strict';
import {
  diagnoseUnavailableCamera,
  isLocalhostHostname,
  mapCameraError,
} from './camera';

test('isLocalhostHostname detects local origins', () => {
  assert.equal(isLocalhostHostname('localhost'), true);
  assert.equal(isLocalhostHostname('127.0.0.1'), true);
  assert.equal(isLocalhostHostname('[::1]'), true);
  assert.equal(isLocalhostHostname('192.168.1.10'), false);
  assert.equal(isLocalhostHostname('example.com'), false);
});

test('diagnoseUnavailableCamera identifies exact cause accurately', () => {
  assert.equal(
    diagnoseUnavailableCamera({
      protocol: 'https:',
      hostname: 'example.com',
      isSecureContext: true,
      isInIframe: false,
      hasMediaDevices: true,
      hasLegacyGetUserMedia: false,
    }),
    null,
  );

  assert.equal(
    diagnoseUnavailableCamera({
      protocol: 'file:',
      hostname: '',
      isSecureContext: false,
      isInIframe: false,
      hasMediaDevices: false,
      hasLegacyGetUserMedia: false,
    })?.code,
    'file-protocol',
  );

  const insecure = diagnoseUnavailableCamera({
    protocol: 'http:',
    hostname: '192.168.1.25',
    isSecureContext: false,
    isInIframe: false,
    hasMediaDevices: false,
    hasLegacyGetUserMedia: false,
  });
  assert.equal(insecure?.code, 'insecure-context');
  assert.ok(insecure?.hint?.includes('192.168.1.25'));

  assert.equal(
    diagnoseUnavailableCamera({
      protocol: 'https:',
      hostname: 'example.run.app',
      isSecureContext: true,
      isInIframe: true,
      hasMediaDevices: false,
      hasLegacyGetUserMedia: false,
    })?.code,
    'iframe-blocked',
  );

  assert.equal(
    diagnoseUnavailableCamera({
      protocol: 'https:',
      hostname: 'example.run.app',
      isSecureContext: true,
      isInIframe: false,
      hasMediaDevices: false,
      hasLegacyGetUserMedia: false,
    })?.code,
    'unsupported',
  );
});

test('mapCameraError maps permission, security, not-found, and busy errors', () => {
  assert.equal(
    mapCameraError({ name: 'NotAllowedError' }).code,
    'permission-denied',
  );
  assert.equal(
    mapCameraError({ name: 'SecurityError' }, {
      protocol: 'https:',
      hostname: 'app.test',
      isSecureContext: true,
      isInIframe: true,
      hasMediaDevices: true,
      hasLegacyGetUserMedia: false,
    }).code,
    'iframe-blocked',
  );
  assert.equal(
    mapCameraError({ name: 'NotFoundError' }).code,
    'not-found',
  );
  assert.equal(
    mapCameraError({ name: 'NotReadableError' }).code,
    'busy-or-error',
  );
});
