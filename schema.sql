-- StudentDesk database schema
-- Run this in Supabase SQL Editor for a NEW, separate project.
-- All records are private to the authenticated administrator account.
-- Disable public sign-ups in Supabase Authentication settings and create your admin user manually.

create table if not exists public.students (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_no text not null, full_name text not null, date_of_birth date, gender text,
 grade text not null, section text, admission_date date, address text, status text default 'Active',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id, student_no)
);
create table if not exists public.guardians (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_id text not null, name text not null, relationship text, phone text, email text, address text,
 created_at timestamptz not null default now()
);
create table if not exists public.attendance (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_id text not null, attendance_date date not null, status text not null, remarks text,
 created_at timestamptz not null default now()
);
create table if not exists public.exam_results (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_id text not null, exam_name text not null, subject text not null, exam_date date,
 full_marks numeric(10,2), obtained_marks numeric(10,2) not null, grade text, remarks text,
 created_at timestamptz not null default now()
);
create table if not exists public.fee_payments (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_id text not null, fee_type text not null, amount numeric(10,2) not null, paid_amount numeric(10,2) default 0,
 due_date date, payment_date date, payment_method text, status text default 'Pending', receipt_no text,
 created_at timestamptz not null default now()
);
create table if not exists public.student_documents (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 student_id text not null, title text not null, document_type text, file_path text, notes text,
 created_at timestamptz not null default now()
);

-- Enable row-level security and owner-only access on every table.
do $$ declare t text; begin
 foreach t in array array['students','guardians','attendance','exam_results','fee_payments','student_documents'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('drop policy if exists "Admin manages own %I" on public.%I',t,t);
  execute format('create policy "Admin manages own %I" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',t,t);
 end loop;
end $$;

create index if not exists students_user_grade_idx on public.students(user_id, grade);
create index if not exists attendance_user_date_idx on public.attendance(user_id, attendance_date);
create index if not exists exam_results_user_student_idx on public.exam_results(user_id, student_id);
create index if not exists fee_payments_user_student_idx on public.fee_payments(user_id, student_id);

-- Private document bucket. Files are stored under the authenticated user's UUID folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('student-documents','student-documents',false,10485760,
 array['application/pdf','image/jpeg','image/png','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public=false, file_size_limit=10485760;

drop policy if exists "Admin uploads own student documents" on storage.objects;
create policy "Admin uploads own student documents" on storage.objects for insert to authenticated
with check (bucket_id='student-documents' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "Admin reads own student documents" on storage.objects;
create policy "Admin reads own student documents" on storage.objects for select to authenticated
using (bucket_id='student-documents' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "Admin updates own student documents" on storage.objects;
create policy "Admin updates own student documents" on storage.objects for update to authenticated
using (bucket_id='student-documents' and (storage.foldername(name))[1]=auth.uid()::text)
with check (bucket_id='student-documents' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "Admin deletes own student documents" on storage.objects;
create policy "Admin deletes own student documents" on storage.objects for delete to authenticated
using (bucket_id='student-documents' and (storage.foldername(name))[1]=auth.uid()::text);


-- Custom sections for Grades 6, 7 and 8. Section names are chosen by the administrator.
create table if not exists public.grade_sections (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 grade text not null check (grade in ('Grade 6','Grade 7','Grade 8')),
 section_name text not null,
 created_at timestamptz not null default now(),
 unique(user_id, grade, section_name)
);
alter table public.grade_sections enable row level security;
drop policy if exists "Admin manages own grade sections" on public.grade_sections;
create policy "Admin manages own grade sections" on public.grade_sections for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.grade_sections to authenticated;
-- Ensure authenticated users have table privileges; RLS still limits rows to their own user_id.
grant select, insert, update, delete on public.students, public.guardians, public.attendance, public.exam_results, public.fee_payments, public.student_documents to authenticated;
