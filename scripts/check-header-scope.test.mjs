import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findHeaderScopeIssues, headerScopeIssues } from './check-header-scope.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the noHeaderScope suppression copied onto the supporters page in 4ebb723b', () => {
  const source = `        <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
        <i18n-t keypath="supporters.headline" tag="h1" scope="global" class="hero-in">
          <template #accent>
            <span class="text-brand">{{ t('supporters.headlineAccent') }}</span>
          </template>
        </i18n-t>`;
  const errors = headerScopeIssues('frontend/app/components/support/Hero.vue', source);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Hero\.vue:1/);
  assert.match(errors[0], /4ebb723b/);
  assert.match(errors[0], /delete the noHeaderScope suppression/);
});

test('rejects scope on a non-header element and allows th, td, and i18n-t', () => {
  assert.equal(headerScopeIssues('x.vue', '<th scope="col">Name</th>').length, 0);
  assert.equal(headerScopeIssues('x.vue', '<td scope="row">Name</td>').length, 0);
  assert.equal(headerScopeIssues('x.vue', '<i18n-t scope="global" keypath="a.b" tag="p"></i18n-t>').length, 0);
  const div = headerScopeIssues('x.vue', '<div scope="col">Name</div>');
  assert.equal(div.length, 1);
  assert.match(div[0], /<div scope>/);
});

test('the working tree has no header-scope suppression', () => {
  assert.deepEqual(findHeaderScopeIssues(repoRoot), []);
});
