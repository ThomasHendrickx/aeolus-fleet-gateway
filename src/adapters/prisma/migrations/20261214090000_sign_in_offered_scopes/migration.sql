-- The server's list of scopes a sign-in client's scope was kept from
-- (decision 0067, oauth-fixed-clients Q3). A client kept before had every
-- scope of its list asked for, so its scope is read as its list.
UPDATE parties
SET credential = jsonb_set(credential, '{client,offeredScopes}', COALESCE((SELECT jsonb_agg(scope) FROM regexp_split_to_table(credential->'client'->>'scope', ' ') AS scope WHERE scope <> ''), '[]'::jsonb))
WHERE credential->>'kind' = 'personSignIn'
  AND NOT (credential->'client' ? 'offeredScopes');
