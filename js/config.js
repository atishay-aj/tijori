// Public settings for encrypted sync. Nothing here is secret: the publishable key only lets the app
// talk to Supabase's sign-in endpoint, and the database refuses it on its own (see supabase/migrations).
// Leave url empty to turn sync off entirely; Tijori then works purely on this device.
export const SYNC = Object.freeze({
  url: 'https://jpkedqifypuuidkfqeir.supabase.co',
  key: 'sb_publishable_bvPg_n2fic91h-gACiZbWg_NLbAVIvr',
});
