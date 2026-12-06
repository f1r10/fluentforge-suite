alter table public.subject_import_jobs add column force_ocr boolean not null default false;
alter table public.subject_import_jobs add column ocr_language text not null default 'aze+eng+rus+tur' check(ocr_language in ('aze','eng','aze+eng','aze+eng+rus+tur','rus','tur'));
