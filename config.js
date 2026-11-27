/* ResQLink configuration — edit this file, then redeploy.
   SHARED DATABASE (so officer, volunteer and citizen phones see each other):
     1. Create a free project at https://supabase.com
     2. Run supabase.sql (included) in the SQL editor
     3. Paste your Project URL and the anon public key below.
   Leave both empty to run in single-browser demo mode. */
window.RESQ_CONFIG = {
  SUPABASE_URL: '',          // e.g. 'https://abcdxyz.supabase.co'
  SUPABASE_KEY: '',          // anon public key (NOT the service_role key)
  PINS: { officer: '1234', volunteer: '1234', ngo: '1234' },   // demo PINs — change before showing others
  ESCALATE_MIN: 3,           // live report with no officer decision after N minutes is escalated
  ACCEPT_MIN: 3              // assigned volunteer who has not accepted after N minutes is flagged
};
