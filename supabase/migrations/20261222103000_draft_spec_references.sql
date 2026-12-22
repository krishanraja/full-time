-- Only v1 was seeded. Four pinned profiles write spec_version = 2. These
-- private draft keys let a clean database store their scripts. The registry
-- remains the only owner of writing policy and no persona is activated here.
with profiles (pundit_id, name, digest) as (values
  ('zen', 'The Reporter', '65b7011f58c55d164b4376edecfdbf34a3ab786fd64451ffdd4c13ea718b15a3'),
  ('romantic', 'The Romantic', 'c1b8d4146adcebfb14b9c48af223a934d625b8e8ffbfce820befa4e8daee06a1'),
  ('doomer', 'The Doomer', '1e705096addcd00c753c0ecdba1a6b307c108885ffc78ade32e23d51803c9ff4'),
  ('banter', 'The Wind-Up', '1925304e85db284dfc4e348592952eedeaf2fe49cf8680727184e93cc96fb98b')
), refs as (
  select *, 'profiles/' || pundit_id || '/1.1.0.json#/spec/' as profile,
         'shared/1.1.0.json#/policy/' as shared
  from profiles
)
insert into public.pundit_specs (
  pundit_id, version, name, doctrine, analytical_weights, evidence_preferences,
  humour_profile, language_profile, prediction_profile, performance_profile,
  required_thresholds, examples, anti_examples, status
)
select pundit_id, 2, name,
  jsonb_build_object('releaseId', 'product-personas-2026-10-26.3',
    'profileSha256', digest, 'profile', profile,
    'sharedSha256', 'f4737d04bfdc3407a511ce5d2a77ca73cdc981f91dda689036abdc2308b26505'),
  jsonb_build_object('ref', shared || 'analyticalWeights'),
  jsonb_build_object('ref', profile || 'evidencePreferences'),
  jsonb_build_object('ref', profile || 'humourMechanisms'),
  jsonb_build_object('ref', profile || 'sentenceCadence'),
  jsonb_build_object('ref', profile || 'predictionStyle'),
  jsonb_build_object('ref', profile || 'performance'),
  jsonb_build_object('ref', shared || 'requiredThresholds'),
  jsonb_build_object('ref', profile || 'positiveExamples'),
  jsonb_build_object('ref', profile || 'antiExamples'),
  'draft'
from refs on conflict (pundit_id, version) do nothing;
