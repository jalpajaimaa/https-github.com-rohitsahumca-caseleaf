-- ============================================================================
-- Caseleaf AI — Fresh Supabase PostgreSQL + pgvector Setup Script
-- Run this entire file in the Supabase Dashboard > SQL Editor on a fresh DB.
-- ============================================================================

-- 1. Required Extensions
create extension if not exists "pgcrypto";
create extension if not exists "vector";
create extension if not exists "pg_trgm";

-- 2. Core Identity & Settings Tables
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'researcher' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  bar_or_institution text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  preferred_model text not null default 'gemini-helium',
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  citation_strictness text not null default 'strict' check (citation_strictness in ('strict', 'balanced')),
  include_contrary_evidence boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 3. Matters / Cases & Membership
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  matter_number text default '',
  jurisdiction text not null default 'India — Commercial / Civil',
  court_or_forum text default '',
  description text default '',
  date_from date,
  date_to date,
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  unique (case_id, user_id)
);

-- Helper function: membership check (SECURITY DEFINER to prevent recursive RLS)
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.is_case_editor(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
      and cm.role in ('owner', 'editor')
  );
$$;

-- 4. Knowledge Base: Collections, Sources, Versions, Pages & Chunks
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  name text not null,
  description text default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  collection_id uuid references public.collections (id) on delete set null,
  uploaded_by uuid not null references auth.users (id),
  title text not null,
  doc_type text not null default 'case_record' check (
    doc_type in ('agreement', 'legislation', 'judgment', 'case_record', 'transcript', 'web_snapshot', 'spreadsheet', 'note')
  ),
  origin_kind text not null default 'upload' check (origin_kind in ('upload', 'paste', 'web', 'sitemap', 'sample')),
  source_url text,
  jurisdiction text default 'India',
  doc_date date,
  tags text[] not null default '{}',
  mime_type text not null,
  storage_path text,
  file_size_bytes bigint not null default 0,
  sha256_hash text,
  current_version int not null default 1,
  page_count int not null default 0,
  signature_status text not null default 'unknown' check (signature_status in ('signed_verified', 'unsigned', 'unclear', 'not_applicable', 'unknown')),
  status text not null default 'queued' check (status in ('queued', 'processing', 'ocr_review', 'ready', 'failed', 'deleted')),
  error_message text,
  approval_status text not null default 'approved' check (approval_status in ('pending', 'approved', 'rejected')),
  selected_for_chat boolean not null default true,
  refresh_interval_hours int,
  last_fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.source_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number int not null,
  storage_path text,
  sha256_hash text,
  cleaned_text text not null default '',
  raw_text text not null default '',
  change_summary text default '',
  approved_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (source_id, version_number)
);

create table if not exists public.source_pages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.sources (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number int not null default 1,
  page_number int not null,
  raw_text text not null default '',
  cleaned_text text not null default '',
  ocr_method text not null default 'native' check (ocr_method in ('native', 'gemini_vision', 'manual_edit', 'transcribe', 'html_parse')),
  quality_score real not null default 1.0,
  suppressed_items jsonb not null default '[]'::jsonb,
  flagged_items jsonb not null default '[]'::jsonb,
  boxes jsonb not null default '[]'::jsonb,
  timestamp_start_sec real,
  timestamp_end_sec real,
  created_at timestamptz not null default now(),
  unique (source_id, version_number, page_number)
);

create table if not exists public.evidence_chunks (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  version_number int not null default 1,
  page_number int not null default 1,
  chunk_index int not null default 0,
  clause_label text default '',
  doc_type text not null default 'case_record',
  jurisdiction text default 'India',
  doc_date date,
  cleaned_text text not null,
  raw_text text not null,
  char_start int not null default 0,
  char_end int not null default 0,
  timestamp_start_sec real,
  timestamp_end_sec real,
  has_proviso_or_exception boolean not null default false,
  has_negation boolean not null default false,
  uncertain_flags jsonb not null default '[]'::jsonb,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(clause_label, '') || ' ' || cleaned_text)) stored,
  created_at timestamptz not null default now()
);

-- 5. Persistent Resumable Ingestion Jobs
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  source_id uuid not null references public.sources (id) on delete cascade,
  job_type text not null check (job_type in ('ingest', 'reprocess', 'ocr_retry', 'web_refresh', 'transcribe')),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  progress_pct int not null default 0 check (progress_pct between 0 and 100),
  stage text not null default 'Queued',
  batch_cursor int not null default 0,
  batch_total int not null default 1,
  attempts int not null default 0,
  max_attempts int not null default 3,
  last_error text,
  next_run_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. Research Threads, Messages, Saved Answers & Templates
create table if not exists public.research_threads (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Research',
  mode text not null default 'research',
  language text not null default 'en' check (language in ('en', 'hi', 'hinglish')),
  selected_source_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.research_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.research_threads (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content_markdown text not null,
  language text not null default 'en',
  mode text not null default 'research',
  engine text not null default 'gemini' check (engine in ('gemini', 'local_search', 'error')),
  model_used text,
  citations jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  contrary_notes jsonb not null default '[]'::jsonb,
  suggested_questions jsonb not null default '[]'::jsonb,
  verification_stats jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid references public.research_messages (id) on delete set null,
  title text not null,
  content_markdown text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.research_templates (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  mode text not null default 'custom',
  prompt_body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  case_id uuid references public.cases (id) on delete cascade,
  action text not null,
  resource_type text not null,
  resource_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 7. Performance & Retrieval Indexes
create index if not exists idx_case_members_user on public.case_members (user_id, case_id);
create index if not exists idx_sources_case_status on public.sources (case_id, status, selected_for_chat);
create index if not exists idx_sources_hash on public.sources (case_id, sha256_hash);
create index if not exists idx_chunks_filter on public.evidence_chunks (case_id, source_id, doc_type, doc_date);
create index if not exists idx_chunks_fts on public.evidence_chunks using gin (fts);
create index if not exists idx_chunks_trgm on public.evidence_chunks using gin (cleaned_text gin_trgm_ops);
create index if not exists idx_chunks_embedding_hnsw on public.evidence_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists idx_jobs_poll on public.ingestion_jobs (status, next_run_at);
create index if not exists idx_messages_thread on public.research_messages (thread_id, created_at);

-- 8. Hybrid Filtered Evidence Retrieval RPC (permission & scope filtered BEFORE ranking)
create or replace function public.match_evidence_chunks(
  p_case_id uuid,
  p_source_ids uuid[],
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_jurisdiction text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_limit int default 18
)
returns table (
  chunk_id uuid,
  source_id uuid,
  source_title text,
  doc_type text,
  version_number int,
  page_number int,
  clause_label text,
  cleaned_text text,
  raw_text text,
  char_start int,
  char_end int,
  timestamp_start_sec real,
  timestamp_end_sec real,
  has_proviso_or_exception boolean,
  has_negation boolean,
  uncertain_flags jsonb,
  semantic_score double precision,
  keyword_score double precision,
  combined_score double precision
)
language sql
stable
as $$
  with permitted as (
    select c.*, s.title as source_title
    from public.evidence_chunks c
    join public.sources s on s.id = c.source_id
    where c.case_id = p_case_id
      and public.is_case_member(p_case_id)
      and s.status = 'ready'
      and s.approval_status = 'approved'
      and c.version_number = s.current_version
      and (p_source_ids is null or array_length(p_source_ids, 1) is null or c.source_id = any(p_source_ids))
      and (p_jurisdiction is null or p_jurisdiction = '' or c.jurisdiction ilike '%' || p_jurisdiction || '%')
      and (p_date_from is null or c.doc_date is null or c.doc_date >= p_date_from)
      and (p_date_to is null or c.doc_date is null or c.doc_date <= p_date_to)
  ),
  scored as (
    select
      p.*,
      case
        when p_query_embedding is not null and p.embedding is not null
          then greatest(0, 1 - (p.embedding <=> p_query_embedding))
        else 0.0
      end as sem_score,
      coalesce(ts_rank_cd(p.fts, plainto_tsquery('english', coalesce(p_query_text, ''))), 0.0) as kw_score
    from permitted p
  )
  select
    id as chunk_id,
    source_id,
    source_title,
    doc_type,
    version_number,
    page_number,
    clause_label,
    cleaned_text,
    raw_text,
    char_start,
    char_end,
    timestamp_start_sec,
    timestamp_end_sec,
    has_proviso_or_exception,
    has_negation,
    uncertain_flags,
    sem_score as semantic_score,
    kw_score as keyword_score,
    (0.65 * sem_score + 0.35 * least(1.0, kw_score)) as combined_score
  from scored
  order by combined_score desc, has_proviso_or_exception desc, page_number asc
  limit least(greatest(p_limit, 1), 60);
$$;

-- 9. Strict Row-Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.collections enable row level security;
alter table public.sources enable row level security;
alter table public.source_versions enable row level security;
alter table public.source_pages enable row level security;
alter table public.evidence_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.research_threads enable row level security;
alter table public.research_messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.research_templates enable row level security;
alter table public.audit_logs enable row level security;

create policy "profiles_own" on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy "settings_own" on public.user_settings for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "cases_select_member" on public.cases for select using (public.is_case_member(id) or owner_id = auth.uid());
create policy "cases_insert_owner" on public.cases for insert with check (owner_id = auth.uid());
create policy "cases_update_editor" on public.cases for update using (public.is_case_editor(id));
create policy "cases_delete_owner" on public.cases for delete using (owner_id = auth.uid());

create policy "members_select" on public.case_members for select using (public.is_case_member(case_id) or user_id = auth.uid());
create policy "members_manage_owner" on public.case_members for all using (
  exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid())
) with check (
  exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid())
);

create policy "collections_rw" on public.collections for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));
create policy "sources_select" on public.sources for select using (public.is_case_member(case_id) and status <> 'deleted');
create policy "sources_write" on public.sources for insert with check (public.is_case_editor(case_id) and uploaded_by = auth.uid());
create policy "sources_update" on public.sources for update using (public.is_case_editor(case_id));
create policy "sources_delete" on public.sources for delete using (public.is_case_editor(case_id));

create policy "versions_rw" on public.source_versions for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));
create policy "pages_rw" on public.source_pages for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));
create policy "chunks_rw" on public.evidence_chunks for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));
create policy "jobs_rw" on public.ingestion_jobs for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));

create policy "threads_rw" on public.research_threads for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());
create policy "messages_rw" on public.research_messages for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());
create policy "saved_rw" on public.saved_answers for all using (public.is_case_member(case_id) and user_id = auth.uid()) with check (public.is_case_member(case_id) and user_id = auth.uid());
create policy "templates_rw" on public.research_templates for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "audit_select" on public.audit_logs for select using (user_id = auth.uid() or (case_id is not null and public.is_case_member(case_id)));

-- Auto-create profile and case owner membership triggers
create or replace function public.handle_new_case()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.case_members (case_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (case_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_cases_add_owner on public.cases;
create trigger trg_cases_add_owner after insert on public.cases
  for each row execute function public.handle_new_case();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_auth_user_created on auth.users;
create trigger trg_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 10. Private Storage Bucket & Strict Path Policies (<case_id>/<source_id>/v<n>/<filename>)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'caseleaf-private',
  'caseleaf-private',
  false,
  26214400,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'image/png',
    'image/jpeg',
    'image/webp',
    'audio/mpeg',
    'audio/wav',
    'audio/webm',
    'video/mp4',
    'video/webm'
  ]
)
on conflict (id) do update set public = false;

drop policy if exists "caseleaf_storage_read" on storage.objects;
create policy "caseleaf_storage_read" on storage.objects for select to authenticated
  using (
    bucket_id = 'caseleaf-private'
    and public.is_case_member((storage.foldername(name))[1]::uuid)
  );

drop policy if exists "caseleaf_storage_insert" on storage.objects;
create policy "caseleaf_storage_insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'caseleaf-private'
    and public.is_case_editor((storage.foldername(name))[1]::uuid)
  );

drop policy if exists "caseleaf_storage_delete" on storage.objects;
create policy "caseleaf_storage_delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'caseleaf-private'
    and public.is_case_editor((storage.foldername(name))[1]::uuid)
  );
