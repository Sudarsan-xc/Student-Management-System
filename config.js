// Configure ONLY your StudentDesk Supabase project here.
// Do not paste a service_role/secret key. Use the project's anon/publishable key.
window.STUDENTDESK_CONFIG = {
  SUPABASE_URL: "https://mikthhttqonivskojdrn.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_6hK8W7uTn6chQy-GV71ZhQ_u17asD5X",
  AI_WORKER_URL: "PASTE_YOUR_CLOUDFLARE_WORKER_URL_HERE"
};
window.EXAM_APP_CONFIG = {
 SUPABASE_URL: "https://mikthhttqonivskojdrn.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_6hK8W7uTn6chQy-GV71ZhQ_u17asD5X",
  AI_WORKER_URL: window.STUDENTDESK_CONFIG.AI_WORKER_URL
};
