'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const sql = fs.readFileSync(require('node:path').join(__dirname, '..', '118_beta_recipe_pair.sql'), 'utf8');

test('les comptes bêta ne rejoignent pas l’exclusion des comptes QA', () => {
    assert.match(sql, /account_origin', ''\) = 'lyann_beta_recipe'/);
    assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.lyann_is_recipe_account/);
    assert.match(sql, /WHERE NOT public\.lyann_is_recipe_account\(p\.id\)/);
    assert.match(sql, /AND NOT public\.lyann_is_recipe_account\(requester_id\)/);
    assert.match(sql, /NOT public\.lyann_is_recipe_account\(owner_id\)/);
});

test('le contrôle de territoire garde un search_path figé et des droits étroits', () => {
    assert.match(sql, /lyann_territory_write_retired\(text\) SET search_path = pg_catalog/);
    assert.match(sql, /lyann_refuse_retired_profile_territory\(\) SET search_path = public, pg_temp/);
    assert.match(sql, /lyann_refuse_retired_request_location\(\) SET search_path = public, pg_temp/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_territory_write_retired\(text\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_refuse_retired_profile_territory\(\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_refuse_retired_request_location\(\) FROM PUBLIC, anon, authenticated/);
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.lyann_refuse_retired/);
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.lyann_territory_write_retired/);
});

test('une prestation mixte est refusée, et les membres réels ne voient pas les comptes bêta', () => {
    assert.match(sql, /LYANN_BETA_RECIPE_ISOLATED/);
    assert.match(sql, /lyann_beta_recipe_visible_to_caller/);
    assert.match(sql, /BEFORE INSERT OR UPDATE OF requester_id, provider_id ON public\.quotes/);
    assert.match(sql, /BEFORE INSERT OR UPDATE OF requester_id, helper_id ON public\.missions/);
    assert.match(sql, /BEFORE INSERT OR UPDATE OF requester_id, provider_id ON public\.payments/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_refuse_mixed_beta_recipe_pair\(uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.lyann_refuse_mixed_beta_recipe_pair/);
});
