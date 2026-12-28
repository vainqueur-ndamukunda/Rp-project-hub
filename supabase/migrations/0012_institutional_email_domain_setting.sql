-- 0012: Configurable institutional email domains for confirmed OTP activation (Open Decision #8).
-- Deliberately empty: no institutional domain is guessed. Claim endpoints return 503 until
-- an ADMIN configures real domain(s) in public.system_settings.

INSERT INTO public.system_settings (key, value, description)
VALUES (
  'auth.institutional_email_domains',
  '[]'::jsonb,
  'Allowed institutional email domains for OTP account activation (Open Decision #8)'
)
ON CONFLICT (key) DO NOTHING;
