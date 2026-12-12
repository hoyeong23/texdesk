// Connection details of the Supabase project that stores accounts and papers.
//
// Leave these empty in the repository. The deploy workflow (.github/workflows/pages.yml) fills them in
// from the repository variables SUPABASE_URL and SUPABASE_KEY (Settings → Secrets and variables →
// Actions → Variables), so every copy of this template talks to its own Supabase project.
// For a copy served locally you may write the values here, but do not commit them.
//
// Both values are meant to be public: they only identify the project. What a visitor can read or
// change is decided by the database rules in supabase/schema.sql, not by keeping these secret.
// Never put the "service_role" / secret key here.

export const SUPABASE_URL = '';
export const SUPABASE_KEY = '';
