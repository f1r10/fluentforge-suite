import crypto from "node:crypto";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) throw new Error("DATABASE_URL is required.");

const latencyBudgetMs = Number(
  process.env.ACCEPTANCE_QUERY_BUDGET_MS || "500",
);
const sql = postgres(databaseUrl, {
  max: 1,
  ssl:
    process.env.DATABASE_SSL === "require"
      ? "require"
      : process.env.DATABASE_SSL === "disable"
        ? false
        : undefined,
  prepare: false,
  connect_timeout: 15,
});

const failures = [];

function fail(message) {
  failures.push(message);
  console.error("FAIL:", message);
}

function pass(message) {
  console.log("PASS:", message);
}

async function verifySchemaSecurity() {
  const [{ count: migrationCount }] = await sql`
    select count(*)::int as count
    from public.fluentforge_schema_migrations
  `;
  if (migrationCount < 34) {
    fail(`Expected at least 34 applied migrations, found ${migrationCount}.`);
  } else {
    pass(`Applied migrations: ${migrationCount}`);
  }

  const requiredRlsTables = [
    "admin_users",
    "admin_recovery_codes",
    "students",
    "student_access_keys",
    "student_sessions",
    "system_settings",
    "questions",
    "exam_attempts",
    "attempt_answers",
    "exam_listening_plays",
    "export_jobs",
    "backups",
    "audit_logs",
    "lesson_revisions",
    "lesson_step_progress",
    "backup_event_restore_batches",
    "subject_teachers",
    "subject_teacher_sessions",
    "subject_import_jobs",
    "subject_media",
    "subject_topics",
    "subject_groups",
    "subject_group_members",
    "subject_catalogs",
    "subject_catalog_items",
    "subject_catalog_students",
    "subject_catalog_groups",
    "subject_workspaces",
    "subject_enrollments",
    "subject_questions",
    "subject_attempts",
    "subject_exams",
    "subject_exam_attempts",
    "subject_lessons",
    "subject_lesson_completion",
  ];
  const rlsRows = await sql`
    select c.relname as table_name, c.relrowsecurity as enabled
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any(${sql.array(requiredRlsTables)})
  `;
  const rlsMap = new Map(
    rlsRows.map((row) => [row.table_name, row.enabled]),
  );
  for (const table of requiredRlsTables) {
    if (rlsMap.get(table) !== true) {
      fail(`RLS is not enabled on public.${table}.`);
    }
  }
  if (requiredRlsTables.every((table) => rlsMap.get(table) === true)) {
    pass("RLS enabled on critical tables");
  }

  const serviceOnlyFunctions = [
    "save_attempt_answer",
    "append_exam_violation",
    "claim_exam_listening_play",
    "select_self_practice_question_ids",
    "student_practice_stats",
    "student_topic_practice_stats",
    "student_practice_daily_stats",
    "student_streak_stats",
    "student_domain_progress",
    "publish_lesson_revision",
    "record_lesson_step_grade",
    "restore_lesson_revision_rows",
    "restore_event_batch",
    "subject_exam_start",
    "subject_exam_save",
    "subject_exam_finish",
    "subject_exam_review",
    "subject_exam_finalize_overdue",
    "complete_subject_lesson",
    "subject_topic_progress",
    "create_subject_student",
    "rotate_subject_student_key",
    "establish_subject_session",
    "register_subject_teacher_session",
    "begin_subject_teacher_reset",
    "commit_subject_import",
    "subject_catalog_visible",
    "subject_catalog_page",
    "subject_catalog_add_item",
    "subject_catalog_move_item",
    "subject_catalog_list",
    "subject_send_message",
    "subject_notification_visible",
    "subject_notification_page",
    "subject_analytics",
    "subject_monitor_page",
    "subject_restore_content",
    "subject_trash_page",
    "subject_backup_snapshot",
    "subject_backup_restore",
    "subject_runtime_ready",
    "generate_subject_self_exam",
  ];
  const functionRows = await sql`
    select
      p.proname,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any(${sql.array(serviceOnlyFunctions)})
  `;
  for (const name of serviceOnlyFunctions) {
    const rows = functionRows.filter((row) => row.proname === name);
    if (!rows.length) {
      fail(`Required RPC public.${name} was not found.`);
      continue;
    }
    if (rows.some((row) => row.authenticated_execute)) {
      fail(`authenticated can execute service-only RPC public.${name}.`);
    }
    if (rows.some((row) => !row.service_execute)) {
      fail(`service_role cannot execute public.${name}.`);
    }
  }
  if (
    serviceOnlyFunctions.every((name) => {
      const rows = functionRows.filter((row) => row.proname === name);
      return (
        rows.length > 0 &&
        rows.every(
          (row) => !row.authenticated_execute && row.service_execute,
        )
      );
    })
  ) {
    pass("Service-only RPC privileges are enforced");
  }

  // Guardrail for lesson completion: service-role execution alone does not
  // establish that a grading event belongs to the catalog activity. Require
  // explicit binding and prevent outside publication/supersession.
  const lessonFunctions = await sql`
    select p.proname, pg_get_functiondef(p.oid) as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('record_lesson_step_grade', 'protect_published_lesson_revision')
  `;
  const lessonByName = new Map(lessonFunctions.map((x) => [x.proname, x.body]));
  const gradeDef = lessonByName.get("record_lesson_step_grade") ?? "";
  const revisionDef = lessonByName.get("protect_published_lesson_revision") ?? "";
  if (!gradeDef.includes("catalog_id") || !gradeDef.includes("entity_id") ||
      !gradeDef.includes("event_type") || !gradeDef.includes("score_percent") ||
      !/step\s*->>\s*'mode'[\s\S]{0,180}attempt[\s\S]{0,130}pass/i.test(gradeDef)) {
    fail("Lesson grade RPC must bind trusted event to catalog/entity and score.");
  } else {
    pass("Lesson grade RPC verifies catalog, entity, event type and score");
  }
  if (!revisionDef.includes("fluentforge.lesson_publish")) {
    fail("Published lesson transitions must be restricted to atomic publisher.");
  } else {
    pass("Published lesson immutability guard requires publication context");
  }
  // PostgreSQL custom configuration variables are freely settable; an
  // authenticated role must not gain restore powers by setting the flag.
  if (!revisionDef.includes("Unprivileged lesson restore context is forbidden") ||
      !revisionDef.includes("current_user")) {
    fail("Lesson restore context lacks an independent privileged-role check.");
  } else {
    pass("Lesson restore bypass rejects user-settable GUC spoofing");
  }

  const catalogLockCols = await sql`
    select column_default, is_nullable
    from information_schema.columns
    where table_schema = 'public' and table_name = 'lesson_revisions'
      and column_name = 'enforce_catalog_locks'
  `;
  if (catalogLockCols.length !== 1 ||
      !String(catalogLockCols[0].column_default ?? "").includes("false") ||
      catalogLockCols[0].is_nullable !== "NO" ||
      !revisionDef.includes("enforce_catalog_locks")) {
    fail("Lesson catalog lockdown must default OFF and remain immutable after publication.");
  } else {
    pass("Catalog locking defaults off, persists and is immutable in published revisions");
  }

  const resetColumns = await sql`
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'exam_attempts'
      and column_name = any(${sql.array(["reset_at", "reset_by"])})
  `;
  const resetColumnNames = new Set(
    resetColumns.map((row) => row.column_name),
  );
  for (const column of ["reset_at", "reset_by"]) {
    if (!resetColumnNames.has(column)) {
      fail(`public.exam_attempts.${column} is missing.`);
    }
  }
  if (
    ["reset_at", "reset_by"].every((column) =>
      resetColumnNames.has(column),
    )
  ) {
    pass("Exam attempt reset metadata columns exist");
  }

  const publicSettings = await sql`
    select key
    from public.system_settings
    where is_public = true
    order by key
  `;
  const publicKeys = publicSettings.map((row) => row.key);
  const expectedPublic = ["branding", "interface"];
  if (JSON.stringify(publicKeys) !== JSON.stringify(expectedPublic)) {
    fail(
      `Unexpected public system settings: ${publicKeys.join(", ") || "(none)"}.`,
    );
  } else {
    pass("Only branding/interface settings are public");
  }

  const [monitoringSetting] = await sql`
    select value, is_public
    from public.system_settings
    where key = 'monitoring'
  `;
  if (!monitoringSetting) {
    fail("Monitoring privacy setting is missing.");
  } else if (monitoringSetting.is_public) {
    fail("Monitoring privacy setting must not be public.");
  } else if (
    monitoringSetting.value?.show_ip !== false
  ) {
    fail("Monitoring IP visibility must default to false.");
  } else {
    pass("Monitoring privacy defaults keep IP addresses hidden");
  }

  const bucketRows = await sql`
    select id, public
    from storage.buckets
    where id = any(${sql.array([
      "media",
      "sources",
      "exports",
      "backups",
      "branding",
    ])})
  `;
  const bucketMap = new Map(
    bucketRows.map((row) => [row.id, row.public]),
  );
  const expectedBuckets = new Map([
    ["media", false],
    ["sources", false],
    ["exports", false],
    ["backups", false],
    ["branding", true],
  ]);
  for (const [bucket, expected] of expectedBuckets) {
    if (bucketMap.get(bucket) !== expected) {
      fail(
        `Storage bucket ${bucket} public=${String(
          bucketMap.get(bucket),
        )}; expected ${expected}.`,
      );
    }
  }
  if (
    [...expectedBuckets].every(
      ([bucket, expected]) => bucketMap.get(bucket) === expected,
    )
  ) {
    pass("Storage bucket privacy flags are correct");
  }

  const requiredIndexes = [
    "questions_active_filter_idx",
    "exam_attempts_monitoring_idx",
    "exam_attempts_student_history_idx",
    "activity_events_student_category_event_created_idx",
    "import_jobs_status_created_idx",
    "media_assets_active_created_idx",
    "question_reports_unresolved_created_idx",
    "exam_listening_plays_attempt_idx",
    "attempt_answers_attempt_updated_idx",
    "exam_attempts_student_exam_active_idx",
    "catalog_assignments_group_conflict_uidx",
    "catalog_assignments_student_conflict_uidx",
    "exam_assignments_group_conflict_uidx",
    "exam_assignments_student_conflict_uidx",
    "notifications_dedupe_key_conflict_uidx",
  ];
  const indexRows = await sql`
    select indexname
    from pg_indexes
    where schemaname = 'public'
      and indexname = any(${sql.array(requiredIndexes)})
  `;
  const foundIndexes = new Set(indexRows.map((row) => row.indexname));
  for (const index of requiredIndexes) {
    if (!foundIndexes.has(index)) fail(`Required index ${index} is missing.`);
  }
  if (requiredIndexes.every((index) => foundIndexes.has(index))) {
    pass("Required hot-path indexes exist");
  }
}

async function explain(query) {
  const rows = await sql.unsafe(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`,
  );
  const raw = rows[0]?.["QUERY PLAN"];
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  const root = Array.isArray(parsed) ? parsed[0] : parsed;
  return {
    executionMs: Number(root?.["Execution Time"] ?? Infinity),
    plan: root?.Plan ?? null,
  };
}

function collectIndexes(plan, output = new Set()) {
  if (!plan || typeof plan !== "object") return output;
  if (typeof plan["Index Name"] === "string") {
    output.add(plan["Index Name"]);
  }
  for (const child of plan.Plans ?? []) collectIndexes(child, output);
  return output;
}

async function expectIndexedQuery(name, query, preferredIndex) {
  await explain(query);
  const result = await explain(query);
  const indexes = collectIndexes(result.plan);

  if (!indexes.size) {
    fail(`${name} did not use any index.`);
  } else {
    pass(`${name} uses index(es): ${[...indexes].join(", ")}`);
  }

  if (preferredIndex && !indexes.has(preferredIndex)) {
    console.warn(
      `INFO: ${name} planner preferred ${[
        ...indexes,
      ].join(", ")} over ${preferredIndex}; the preferred index is still required by the schema acceptance check.`,
    );
  }

  if (result.executionMs > latencyBudgetMs) {
    fail(
      `${name} took ${result.executionMs.toFixed(
        2,
      )} ms; budget is ${latencyBudgetMs} ms.`,
    );
  } else {
    pass(
      `${name} execution ${result.executionMs.toFixed(
        2,
      )} ms <= ${latencyBudgetMs} ms`,
    );
  }
}

async function verifyPerformance() {
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  await sql.unsafe("begin");
  try {
    const [student] = await sql`
      insert into public.students(
        first_name,
        last_name,
        username,
        status,
        interface_language
      )
      values (
        'Acceptance',
        'Student',
        ${`acceptance-${suffix}`},
        'active',
        'en'
      )
      returning id
    `;

    const [exam] = await sql`
      insert into public.exams(title, status)
      values (${`Acceptance ${suffix}`}, 'active')
      returning id
    `;

    const [grammarQuestion] = await sql`
      insert into public.questions(
        question_type,
        prompt,
        context_kind,
        status
      )
      values (
        'single_choice',
        ${`Acceptance grammar ${suffix}`},
        'none',
        'active'
      )
      returning id
    `;

    const [readingQuestion] = await sql`
      insert into public.questions(
        question_type,
        prompt,
        context_kind,
        status
      )
      values (
        'short_answer',
        ${`Acceptance reading ${suffix}`},
        'reading',
        'active'
      )
      returning id
    `;

    const [listeningQuestion] = await sql`
      insert into public.questions(
        question_type,
        prompt,
        context_kind,
        status
      )
      values (
        'listening_transcription',
        ${`Acceptance listening ${suffix}`},
        'listening',
        'active'
      )
      returning id
    `;

    const [vocabulary] = await sql`
      insert into public.vocabulary_entries(word, status)
      values (${`acceptance-vocab-${suffix}`}, 'active')
      returning id
    `;

    const [reusableContextQuestion] = await sql`
      insert into public.questions(
        question_type,
        prompt,
        context_kind,
        reusable_independently,
        learning_language,
        level,
        status
      )
      values (
        'single_choice',
        ${`Acceptance reusable context ${suffix}`},
        'reading',
        true,
        'en',
        'C2',
        'active'
      )
      returning id
    `;

    const [boundContextQuestion] = await sql`
      insert into public.questions(
        question_type,
        prompt,
        context_kind,
        reusable_independently,
        learning_language,
        level,
        status
      )
      values (
        'single_choice',
        ${`Acceptance bound context ${suffix}`},
        'reading',
        false,
        'en',
        'C2',
        'active'
      )
      returning id
    `;

    const selectedStandalone = await sql`
      select question_id
      from public.select_self_practice_question_ids(
        ${student.id},
        100,
        'en',
        'C2',
        null,
        null,
        null,
        null,
        'all',
        false
      )
    `;
    const standaloneIds = new Set(
      selectedStandalone.map((row) => row.question_id),
    );
    if (
      standaloneIds.has(reusableContextQuestion.id) ||
      standaloneIds.has(boundContextQuestion.id)
    ) {
      fail(
        "Self-practice selector included a reading/listening contextual question outside its parent activity.",
      );
    } else {
      pass(
        "Self-practice selector keeps all contextual questions bound to their parent activity",
      );
    }

    await sql`
      insert into public.activity_events(
        student_id,
        category,
        event_type,
        entity_type,
        entity_id,
        is_correct
      )
      values
        (
          ${student.id},
          'practice',
          'practice_answer',
          'question',
          ${grammarQuestion.id},
          true
        ),
        (
          ${student.id},
          'practice',
          'practice_answer',
          'question',
          ${readingQuestion.id},
          false
        ),
        (
          ${student.id},
          'practice',
          'practice_answer',
          'question',
          ${listeningQuestion.id},
          true
        ),
        (
          ${student.id},
          'practice',
          'vocabulary_answer',
          'vocabulary',
          ${vocabulary.id},
          true
        )
    `;

    const domainRows = await sql`
      select domain, attempts, correct, incorrect, accuracy
      from public.student_domain_progress(${student.id})
    `;
    const domainMap = new Map(
      domainRows.map((row) => [row.domain, row]),
    );

    for (const domain of [
      "grammar",
      "vocabulary",
      "reading",
      "listening",
    ]) {
      if (!domainMap.has(domain)) {
        fail(`student_domain_progress missing ${domain} row.`);
      }
    }

    const expectedDomainStats = {
      grammar: { attempts: 1, correct: 1, incorrect: 0 },
      vocabulary: { attempts: 1, correct: 1, incorrect: 0 },
      reading: { attempts: 1, correct: 0, incorrect: 1 },
      listening: { attempts: 1, correct: 1, incorrect: 0 },
    };

    for (const [domain, expected] of Object.entries(
      expectedDomainStats,
    )) {
      const row = domainMap.get(domain);
      if (
        !row ||
        Number(row.attempts) !== expected.attempts ||
        Number(row.correct) !== expected.correct ||
        Number(row.incorrect) !== expected.incorrect
      ) {
        fail(
          `student_domain_progress returned unexpected ${domain} metrics.`,
        );
      }
    }

    if (
      Object.entries(expectedDomainStats).every(([domain, expected]) => {
        const row = domainMap.get(domain);
        return (
          row &&
          Number(row.attempts) === expected.attempts &&
          Number(row.correct) === expected.correct &&
          Number(row.incorrect) === expected.incorrect
        );
      })
    ) {
      pass("Student domain progress metrics are correct");
    }

    await sql.unsafe(`
      insert into public.questions(
        question_type,
        prompt,
        learning_language,
        level,
        status,
        updated_at
      )
      select
        case when n % 3 = 0 then 'short_answer' else 'single_choice' end,
        'Acceptance question ' || n || ' ${suffix}',
        case when n % 2 = 0 then 'en' else 'az' end,
        case
          when n % 4 = 0 then 'B1'
          when n % 4 = 1 then 'A2'
          when n % 4 = 2 then 'B2'
          else 'A1'
        end,
        'active',
        now() - ((n % 1000) || ' seconds')::interval
      from generate_series(1, 20000) as n
    `);

    await sql`
      insert into public.activity_events(
        student_id,
        category,
        event_type,
        entity_type,
        created_at
      )
      select
        ${student.id},
        case when n % 5 = 0 then 'activity' else 'practice' end,
        case when n % 7 = 0 then 'catalog_opened' else 'practice_answer' end,
        'question',
        now() - ((n % 50000) || ' milliseconds')::interval
      from generate_series(1, 40000) as n
    `;

    await sql`
      insert into public.exam_attempts(
        exam_id,
        student_id,
        attempt_number,
        status,
        snapshot,
        started_at
      )
      select
        ${exam.id},
        ${student.id},
        n,
        case when n % 2 = 0 then 'graded'::public.attempt_status else 'submitted'::public.attempt_status end,
        '{}'::jsonb,
        now() - ((n % 5000) || ' seconds')::interval
      from generate_series(1, 5000) as n
    `;

    await sql.unsafe(
      "analyze public.questions; analyze public.activity_events; analyze public.exam_attempts;",
    );

    await expectIndexedQuery(
      "Question Bank filtered list",
      `
        select id, prompt
        from public.questions
        where deleted_at is null
          and status = 'active'
          and learning_language = 'en'
          and level = 'B1'
          and question_type = 'single_choice'
        order by updated_at desc
        limit 50
      `,
      "questions_active_filter_idx",
    );

    await expectIndexedQuery(
      "Student practice activity timeline",
      `
        select id, created_at
        from public.activity_events
        where student_id = '${student.id}'
          and category = 'practice'
          and event_type = 'practice_answer'
        order by created_at desc
        limit 100
      `,
      "activity_events_student_category_event_created_idx",
    );

    await expectIndexedQuery(
      "Teacher exam monitoring",
      `
        select id, started_at
        from public.exam_attempts
        where exam_id = '${exam.id}'
          and status = 'graded'
        order by started_at desc
        limit 100
      `,
      "exam_attempts_monitoring_idx",
    );
  } finally {
    await sql.unsafe("rollback");
  }
}

async function verifyLessonRestoreRpc() {
  await sql.unsafe("begin");
  try {
    await sql.unsafe("DO $verify_restore$\nDECLARE\n  v_catalog uuid;\n  v_revision uuid := gen_random_uuid();\n  v_record jsonb;\n  v_inserted integer;\n  v_blocked boolean;\nBEGIN\n  INSERT INTO public.catalogs(name,status)\n    VALUES ('Restore acceptance catalog','active')\n    RETURNING id INTO v_catalog;\n  v_record := jsonb_build_object(\n    'id',v_revision,'catalog_id',v_catalog,'revision',1,\n    'state','published','title','Restore acceptance',\n    'description','','sequential',true,'enforce_catalog_locks',false,\n    'steps',jsonb_build_array(jsonb_build_object(\n      'id',gen_random_uuid(),'kind','theory','title','Introduction',\n      'required',true,'mode','view','body','Read this introduction')),\n    'created_at',now(),'published_at',now()\n  );\n  SELECT public.restore_lesson_revision_rows(jsonb_build_array(v_record))\n    INTO v_inserted;\n  IF v_inserted <> 1 THEN\n    RAISE EXCEPTION 'Published revision could not be restored';\n  END IF;\n  SELECT public.restore_lesson_revision_rows(jsonb_build_array(v_record))\n    INTO v_inserted;\n  IF v_inserted <> 0 THEN\n    RAISE EXCEPTION 'Retry duplicated previously restored revision';\n  END IF;\n  v_blocked := false;\n  BEGIN\n    PERFORM public.restore_lesson_revision_rows(jsonb_build_array(\n      jsonb_set(v_record,'{title}','\"tampered\"'::jsonb)\n    ));\n  EXCEPTION WHEN raise_exception THEN\n    v_blocked := true;\n  END;\n  IF NOT v_blocked THEN\n    RAISE EXCEPTION 'Restore overwrote a conflicting published revision';\n  END IF;\n  v_blocked := false;\n  BEGIN\n    UPDATE public.lesson_revisions SET title='tampered' WHERE id=v_revision;\n  EXCEPTION WHEN raise_exception THEN\n    v_blocked := true;\n  END;\n  IF NOT v_blocked THEN\n    RAISE EXCEPTION 'Immutable lesson was editable outside restore RPC';\n  END IF;\nEND $verify_restore$;");
    pass("Restricted lesson restore supports idempotent retry and rejects tampering");
  } finally {
    await sql.unsafe("rollback");
  }
}

async function verifyIdempotentEventRestore() {
  await sql.unsafe("begin");
  try {
    await sql.unsafe(`DO $test$
DECLARE
  v_backup uuid;
  v_events jsonb;
  v_count integer;
  v_blocked boolean := false;
BEGIN
  INSERT INTO public.backups(kind,status,manifest,restore_state)
    VALUES ('manual','processing','{}'::jsonb,'{}'::jsonb)
    RETURNING id INTO v_backup;
  SELECT jsonb_agg(jsonb_build_object(
    'category','activity','event_type','restore_test',
    'details',jsonb_build_object('source_seq',n),
    'created_at','2026-10-19T00:00:00Z'
  )) INTO v_events FROM generate_series(1,250) AS n;
  SELECT public.restore_event_batch(v_backup,'activity_events',0,v_events)
    INTO v_count;
  IF v_count <> 250 THEN RAISE EXCEPTION 'Initial 250-event restore failed'; END IF;
  SELECT public.restore_event_batch(v_backup,'activity_events',0,v_events)
    INTO v_count;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Replay duplicated first batch'; END IF;
  SELECT count(*) INTO v_count FROM public.activity_events
    WHERE event_type='restore_test';
  IF v_count <> 250 THEN RAISE EXCEPTION 'Replay count mismatch'; END IF;
  BEGIN
    PERFORM public.restore_event_batch(v_backup,'activity_events',0,
      jsonb_build_array(jsonb_build_object('event_type','tampered')));
  EXCEPTION WHEN raise_exception THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Conflicting event replay accepted'; END IF;
  SELECT public.restore_event_batch(v_backup,'activity_events',1,
    jsonb_build_array(jsonb_build_object(
      'category','activity','event_type','restore_test',
      'details',jsonb_build_object('source_seq',251),
      'created_at','2026-10-19T00:00:00Z')))
    INTO v_count;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Second batch failed'; END IF;
  SELECT count(*) INTO v_count FROM public.activity_events
    WHERE event_type='restore_test';
  IF v_count <> 251 THEN RAISE EXCEPTION 'Multi-batch total incorrect'; END IF;
  -- Audit logs use an independent ledger namespace from activity events.
  SELECT public.restore_event_batch(v_backup,'audit_logs',0,
    jsonb_build_array(jsonb_build_object(
      'actor_type','system','action','restore_audit_test',
      'details',jsonb_build_object('source','fixture'),
      'created_at','2026-10-19T00:00:00Z')))
    INTO v_count;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Initial audit restore failed'; END IF;
  SELECT public.restore_event_batch(v_backup,'audit_logs',0,
    jsonb_build_array(jsonb_build_object(
      'actor_type','system','action','restore_audit_test',
      'details',jsonb_build_object('source','fixture'),
      'created_at','2026-10-19T00:00:00Z')))
    INTO v_count;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Audit retry duplicated event'; END IF;
  SELECT count(*) INTO v_count FROM public.audit_logs
    WHERE action='restore_audit_test';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Audit replay count incorrect'; END IF;
END $test$;`);
    pass("Interrupted append-only batch retry is idempotent and detects altered replay");
  } finally {
    await sql.unsafe("rollback");
  }
}

async function verifySubjectIsolation() {
  const subjectTables = ["subject_teachers", "subject_teacher_sessions", "subject_import_jobs", "subject_media", "subject_topics", "subject_groups", "subject_group_members", "subject_catalogs", "subject_catalog_items", "subject_catalog_students", "subject_catalog_groups", "subject_threads", "subject_messages", "subject_notifications", "subject_notification_reads", "subject_audit", "subject_restore_records", "subject_backups", "subject_workspaces", "subject_enrollments", "subject_questions", "subject_attempts", "subject_exams", "subject_exam_attempts", "subject_lessons", "subject_lesson_completion"];
  const privileges = await sql`
    select table_name,
      has_table_privilege('authenticated', 'public.' || table_name, 'SELECT,INSERT,UPDATE,DELETE') as authenticated_access,
      has_table_privilege('anon', 'public.' || table_name, 'SELECT,INSERT,UPDATE,DELETE') as anon_access,
      has_table_privilege('service_role', 'public.' || table_name, 'SELECT') as service_read
    from unnest(${sql.array(subjectTables)}::text[]) as t(table_name)
  `;
  if (privileges.some((row) => row.authenticated_access || row.anon_access || !row.service_read)) {
    fail("Subject tables must be accessible only to the service role.");
  } else {
    pass("Subject tables deny direct student/teacher/anonymous access");
  }

  await sql.unsafe("begin");
  try {
    await sql.unsafe(`DO $subject_test$
DECLARE
  t1 uuid;
  t2 uuid;
  w1 uuid;
  w2 uuid;
  s uuid;
  q uuid;
  a uuid;
  blocked boolean;
  suffix text := substring(replace(gen_random_uuid()::text, '-', '') from 1 for 12);
BEGIN
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES (gen_random_uuid(),'subject-a-'||suffix,'A') RETURNING id INTO t1;
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES (gen_random_uuid(),'subject-b-'||suffix,'B') RETURNING id INTO t2;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES ('history','A',t1,2027) RETURNING id INTO w1;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES ('history','B',t2,2027) RETURNING id INTO w2;
  INSERT INTO public.students(first_name,last_name,username,status,interface_language) VALUES ('Subject','Test','subject-test-'||suffix,'active','az') RETURNING id INTO s;
  INSERT INTO public.subject_enrollments(workspace_id,student_id) VALUES (w1,s),(w2,s);
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key)
    VALUES (w1,'az_history','Test','single','Test','["A","B"]'::jsonb,'0'::jsonb) RETURNING id INTO q;
  blocked := false;
  BEGIN
    INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score) VALUES (w2,q,s,'0'::jsonb,1);
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN blocked := true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'Cross-workspace answer accepted'; END IF;
  INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score) VALUES (w1,q,s,'0'::jsonb,1) RETURNING id INTO a;
  blocked := false;
  BEGIN UPDATE public.subject_questions SET prompt='Tampered' WHERE id=q;
  EXCEPTION WHEN check_violation THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Published question mutable'; END IF;
  blocked := false;
  BEGIN UPDATE public.subject_attempts SET score=0 WHERE id=a;
  EXCEPTION WHEN check_violation THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Graded attempt mutable'; END IF;
  UPDATE public.subject_enrollments SET active=false WHERE workspace_id=w1 AND student_id=s;
  blocked := false;
  BEGIN INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score) VALUES (w1,q,s,'0'::jsonb,1);
  EXCEPTION WHEN check_violation THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Revoked enrollment accepted'; END IF;
END $subject_test$;`);
    pass("Subject isolation, enrollment revocation and assessment immutability");
  } finally {
    await sql.unsafe("rollback");
  }
}

async function verifySubjectExams() {
  await sql.unsafe("begin");
  try {
    await sql.unsafe(`DO $exam_test$
DECLARE
  t uuid;
  w uuid;
  s uuid;
  s2 uuid;
  q1 uuid;
  q2 uuid;
  q3 uuid;
  ex uuid;
  a public.subject_exam_attempts;
  b public.subject_exam_attempts;
  blocked boolean;
  suffix text := substring(replace(gen_random_uuid()::text, '-', '') from 1 for 12);
BEGIN
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES (gen_random_uuid(),'exam-t-'||suffix,'Teacher') RETURNING id INTO t;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES ('history','Exam',t,2027) RETURNING id INTO w;
  INSERT INTO public.students(first_name,last_name,username,status,interface_language) VALUES ('Exam','A','exam-a-'||suffix,'active','az') RETURNING id INTO s;
  INSERT INTO public.students(first_name,last_name,username,status,interface_language) VALUES ('Exam','B','exam-b-'||suffix,'active','az') RETURNING id INTO s2;
  INSERT INTO public.subject_enrollments(workspace_id,student_id) VALUES (w,s),(w,s2);
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,exam_only)
    VALUES(w,'az_history','Test','single','Test','["A","B"]'::jsonb,'0'::jsonb,true) RETURNING id INTO q1;
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,exam_only)
    VALUES(w,'az_history','Test','multi_select','Test','["A","B","C"]'::jsonb,'[0,2]'::jsonb,true) RETURNING id INTO q2;
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,source_text,options,answer_key,exam_only)
    VALUES(w,'az_history','Test','source_written','Test','Source','[]'::jsonb,'"Rubric"'::jsonb,true) RETURNING id INTO q3;
  blocked := false;
  BEGIN INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score) VALUES(w,q1,s,'0'::jsonb,1);
  EXCEPTION WHEN check_violation THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Protected exam question allowed in practice'; END IF;
  blocked := false;
  BEGIN INSERT INTO public.subject_exams(workspace_id,title,mode,duration_minutes,question_ids) VALUES(w,'Invalid','dim_2027',10,array[q1,q2,q3]);
  EXCEPTION WHEN check_violation THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Invalid DIM distribution accepted'; END IF;
  INSERT INTO public.subject_exams(workspace_id,title,mode,duration_minutes,question_ids) VALUES(w,'Valid','custom',10,array[q1,q2,q3]) RETURNING id INTO ex;
  a := public.subject_exam_start(w,ex,s);
  b := public.subject_exam_start(w,ex,s);
  IF a.id <> b.id OR a.deadline_at <> b.deadline_at THEN RAISE EXCEPTION 'Restart reset timer or created another attempt'; END IF;
  blocked := false;
  BEGIN PERFORM public.subject_exam_save(w,a.id,s2,q1,'0'::jsonb);
  EXCEPTION WHEN raise_exception THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Cross-student save accepted'; END IF;
  blocked := false;
  BEGIN PERFORM public.subject_exam_save(w,a.id,s,q2,'[0,0]'::jsonb);
  EXCEPTION WHEN raise_exception THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Duplicate selections accepted'; END IF;
  PERFORM public.subject_exam_save(w,a.id,s,q1,'0'::jsonb);
  PERFORM public.subject_exam_save(w,a.id,s,q2,'[2,0]'::jsonb);
  PERFORM public.subject_exam_save(w,a.id,s,q3,'"Response"'::jsonb);
  b := public.subject_exam_finish(w,a.id,s,true);
  IF b.submitted_at IS NOT NULL THEN RAISE EXCEPTION 'Expiry check submitted early'; END IF;
  b := public.subject_exam_finish(w,a.id,s,false);
  IF b.grades -> q1::text <> '1'::jsonb OR b.grades -> q2::text <> '1'::jsonb OR b.grades -> q3::text <> 'null'::jsonb THEN
    RAISE EXCEPTION 'Automatic exam grading failed';
  END IF;
  PERFORM public.subject_exam_review(w,a.id,q3,0.5,'Review');
  b := public.subject_exam_finish(w,a.id,s,false);
  IF b.grades -> q3::text <> '0.5'::jsonb THEN RAISE EXCEPTION 'Review was lost on repeated submission'; END IF;
  blocked := false;
  BEGIN PERFORM public.subject_exam_save(w,a.id,s,q1,'1'::jsonb);
  EXCEPTION WHEN raise_exception THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Submitted attempt editable'; END IF;
  b := public.subject_exam_start(w,ex,s2);
  UPDATE public.subject_exam_attempts SET started_at=now()-interval '11 minutes',deadline_at=now()-interval '1 minute' WHERE id=b.id;
  blocked := false;
  BEGIN PERFORM public.subject_exam_save(w,b.id,s2,q1,'0'::jsonb);
  EXCEPTION WHEN raise_exception THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Late answer accepted'; END IF;
  IF public.subject_exam_finalize_overdue(w)<>1 THEN RAISE EXCEPTION 'Overdue exam not finalized'; END IF;
  SELECT * INTO b FROM public.subject_exam_attempts WHERE id=b.id;
  IF b.submitted_at IS NULL OR b.grades -> q1::text <> '0'::jsonb THEN RAISE EXCEPTION 'Expiry grading failed'; END IF;
END $exam_test$;`);
    pass("Timed subject exams: protected bank, timer, scoped saves, grading, review and expiry");
  } finally { await sql.unsafe("rollback"); }
}

async function verifySubjectLearning() {
  await sql.unsafe("begin");
  try {
    await sql.unsafe(`DO $learning_test$
DECLARE
  t uuid;
  w uuid;
  other_workspace uuid;
  s uuid;
  other_student uuid;
  q uuid;
  protected_q uuid;
  pending_q uuid;
  lesson uuid;
  blocked boolean;
  counts record;
  suffix text := substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(gen_random_uuid(),'learning-t-'||suffix,'Teacher') RETURNING id INTO t;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES('history','Learning',t,2027) RETURNING id INTO w;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES('history','Other',t,2027) RETURNING id INTO other_workspace;
  INSERT INTO public.students(first_name,last_name,username,status,interface_language) VALUES('Learning','A','learning-a-'||suffix,'active','az') RETURNING id INTO s;
  INSERT INTO public.students(first_name,last_name,username,status,interface_language) VALUES('Learning','B','learning-b-'||suffix,'active','az') RETURNING id INTO other_student;
  INSERT INTO public.subject_enrollments(workspace_id,student_id) VALUES(w,s),(other_workspace,other_student);
  INSERT INTO public.subject_lessons(workspace_id,strand,topic,title,body,timeline)
  VALUES(w,'az_history','Chronology','Lesson','Theory','[{"date":"1918","event":"Fixture"}]'::jsonb) RETURNING id INTO lesson;
  PERFORM public.complete_subject_lesson(w,lesson,s);
  PERFORM public.complete_subject_lesson(w,lesson,s);
  IF (SELECT count(*) FROM public.subject_lesson_completion WHERE lesson_id=lesson)<>1 THEN RAISE EXCEPTION 'Duplicate lesson completion'; END IF;
  blocked:=false;
  BEGIN PERFORM public.complete_subject_lesson(other_workspace,lesson,other_student);
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Cross-workspace lesson completed'; END IF;
  blocked:=false;
  BEGIN UPDATE public.subject_lessons SET body='Tampered' WHERE id=lesson;
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Published lesson mutable'; END IF;

  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key)
  VALUES(w,'az_history','Chronology','single','Practice','["A","B"]'::jsonb,'0'::jsonb) RETURNING id INTO q;
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,exam_only)
  VALUES(w,'az_history','Chronology','single','Protected','["A","B"]'::jsonb,'0'::jsonb,true) RETURNING id INTO protected_q;
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,source_text,options,answer_key)
  VALUES(w,'az_history','Chronology','source_written','Written','Source','[]'::jsonb,'"Rubric"'::jsonb) RETURNING id INTO pending_q;
  INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score,created_at)
  VALUES(w,q,s,'0'::jsonb,1,now()-interval '2 minutes'),(w,q,s,'1'::jsonb,0,now()-interval '1 minute');
  INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score)
  VALUES(w,pending_q,s,'"Pending response"'::jsonb,null);
  SELECT * INTO counts FROM public.subject_topic_progress(w,s) WHERE topic='Chronology';
  IF counts.question_count<>2 OR counts.graded_count<>1 OR counts.mean_score IS DISTINCT FROM 0::numeric THEN
    RAISE EXCEPTION 'Topic progress counted duplicate, pending or protected question incorrectly';
  END IF;
  SELECT * INTO counts FROM public.subject_topic_progress(w,other_student) WHERE topic='Chronology';
  IF counts.graded_count<>0 OR counts.mean_score IS NOT NULL THEN RAISE EXCEPTION 'Cross-student progress leaked'; END IF;
  UPDATE public.subject_enrollments SET active=false WHERE workspace_id=w AND student_id=s;
  blocked:=false;
  BEGIN PERFORM public.complete_subject_lesson(w,lesson,s);
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Revoked student completed lesson'; END IF;
  SELECT * INTO counts FROM public.subject_topic_progress(w,null) WHERE topic='Chronology';
  IF counts.graded_count<>0 THEN RAISE EXCEPTION 'Inactive enrollment counted in mastery'; END IF;
END $learning_test$;`);
    pass("Subject lesson completion, immutable content and latest-answer mastery");
  } finally { await sql.unsafe("rollback"); }
}

async function verifySubjectStudentAccounts() {
  await sql.unsafe("begin");
  try {
    await sql.unsafe(`DO $account_test$
DECLARE
  t1 uuid;
  t2 uuid;
  teacher_auth uuid:=gen_random_uuid();
  other_teacher_auth uuid:=gen_random_uuid();
  student_auth uuid:=gen_random_uuid();
  student_session uuid:=gen_random_uuid();
  legacy_auth uuid:=gen_random_uuid();
  legacy_session uuid:=gen_random_uuid();
  w1 uuid;
  w2 uuid;
  s uuid;
  legacy uuid;
  blocked boolean;
  suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(teacher_auth,'account-t1-'||suffix,'A') RETURNING id INTO t1;
  INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(other_teacher_auth,'account-t2-'||suffix,'B') RETURNING id INTO t2;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES('history','A',t1,2027) RETURNING id INTO w1;
  INSERT INTO public.subject_workspaces(subject,title,teacher_id,curriculum_year) VALUES('history','B',t2,2027) RETURNING id INTO w2;
  blocked:=false;
  BEGIN PERFORM public.create_subject_student(w2,teacher_auth,student_auth,'Subject','Only','account-s-'||suffix,repeat('a',64),'AAAA');
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Teacher provisioned cross-workspace account'; END IF;
  s:=public.create_subject_student(w1,teacher_auth,student_auth,'Subject','Only','account-s-'||suffix,repeat('a',64),'AAAA');
  IF NOT EXISTS(SELECT 1 FROM public.students WHERE id=s AND subject_only) OR
     NOT EXISTS(SELECT 1 FROM public.subject_enrollments WHERE workspace_id=w1 AND student_id=s AND active) OR
     NOT EXISTS(SELECT 1 FROM public.student_access_keys WHERE student_id=s AND key_hash=repeat('a',64)) OR
     EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=student_auth) THEN
    RAISE EXCEPTION 'Subject account was not scoped atomically';
  END IF;
  INSERT INTO public.student_sessions(student_id,auth_session_id) VALUES(s,student_session);
  PERFORM set_config('request.jwt.claim.sub',student_auth::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',student_auth,'session_id',student_session,'role','authenticated')::text,true);
  IF public.current_subject_student_id() IS DISTINCT FROM s OR public.current_student_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Subject-only identity exposed legacy privileges';
  END IF;
  PERFORM public.rotate_subject_student_key(w1,teacher_auth,s,repeat('b',64),'BBBB');
  IF public.current_subject_student_id() IS NOT NULL THEN RAISE EXCEPTION 'Revoked subject session still valid'; END IF;
  blocked:=false;
  BEGIN PERFORM public.establish_subject_session(s,repeat('a',64),gen_random_uuid(),null,null);
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Old access key created session'; END IF;
  PERFORM public.establish_subject_session(s,repeat('b',64),gen_random_uuid(),null,null);
  PERFORM public.register_subject_teacher_session(t1,1,gen_random_uuid());
  UPDATE public.subject_teachers SET enabled=false WHERE id=t1;
  IF EXISTS(SELECT 1 FROM public.subject_teacher_sessions WHERE teacher_id=t1 AND revoked_at IS NULL)
    OR EXISTS(SELECT 1 FROM public.student_sessions WHERE student_id=s AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Disabled teacher left active sessions';
  END IF;
  blocked:=false;
  BEGIN PERFORM public.register_subject_teacher_session(t1,1,gen_random_uuid());
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Disabled teacher opened session'; END IF;
  UPDATE public.subject_teachers SET enabled=true,credential_epoch=2 WHERE id=t1;
  blocked:=false;
  BEGIN PERFORM public.register_subject_teacher_session(t1,1,gen_random_uuid());
  EXCEPTION WHEN raise_exception THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Old credential epoch opened session'; END IF;
  PERFORM public.register_subject_teacher_session(t1,2,gen_random_uuid());
  INSERT INTO public.students(auth_user_id,first_name,last_name,username,status) VALUES(legacy_auth,'Legacy','Student','account-legacy-'||suffix,'active') RETURNING id INTO legacy;
  INSERT INTO public.student_sessions(student_id,auth_session_id) VALUES(legacy,legacy_session);
  PERFORM set_config('request.jwt.claim.sub',legacy_auth::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',legacy_auth,'session_id',legacy_session,'role','authenticated')::text,true);
  IF public.current_student_id() IS DISTINCT FROM legacy OR public.current_subject_student_id() IS DISTINCT FROM legacy THEN
    RAISE EXCEPTION 'Existing student lost legacy access';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
END $account_test$;`);
    pass("Subject-only student creation, session revocation and legacy isolation");
  } finally { await sql.unsafe("rollback"); }
}

async function verifyPlatformSubjects(){
  await sql.unsafe("begin");
  try{
    await sql.unsafe(`DO $platform$
DECLARE
  owner_id uuid:=gen_random_uuid();
  english_auth uuid:=gen_random_uuid();
  history_auth uuid:=gen_random_uuid();
  e uuid; h uuid; ew uuid; hw uuid; s uuid; blocked boolean;
  suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
  INSERT INTO public.user_roles(user_id,role) VALUES(owner_id,'teacher');
  e:=public.provision_subject_teacher(owner_id,english_auth,'english-'||suffix,'English','english','English workspace',2027);
  h:=public.provision_subject_teacher(owner_id,history_auth,'history-'||suffix,'History','history','History workspace',2027);
  SELECT id INTO ew FROM public.subject_workspaces WHERE teacher_id=e;
  SELECT id INTO hw FROM public.subject_workspaces WHERE teacher_id=h;
  IF ew IS NULL OR hw IS NULL OR EXISTS(SELECT 1 FROM public.user_roles WHERE user_id IN (english_auth,history_auth)) THEN RAISE EXCEPTION 'Teacher provisioning failed isolation'; END IF;
  blocked:=false;
  BEGIN INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(e,'history','Wrong',2027);
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Teacher subject mismatch accepted'; END IF;
  blocked:=false;
  BEGIN INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(ew,'az_history','Wrong','single','Test','["A","B"]'::jsonb,'0'::jsonb);
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'English workspace accepted history content'; END IF;
  INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(ew,'english','Grammar','single','Test','["A","B"]'::jsonb,'0'::jsonb);
  blocked:=false;
  BEGIN INSERT INTO public.subject_lessons(workspace_id,strand,topic,title,body,material_kind) VALUES(hw,'az_history','Wrong','Wrong','Text','listening');
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'History workspace accepted language material'; END IF;
  s:=public.create_subject_student(hw,history_auth,gen_random_uuid(),'Scoped','Student','scope-'||suffix,repeat('c',64),'CCCC');
  blocked:=false;
  BEGIN INSERT INTO public.subject_enrollments(workspace_id,student_id) VALUES(ew,s);
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'Scoped student shared with another teacher'; END IF;
END $platform$;`);
    pass("Platform subject provisioning and database-level teacher/student/content separation");
  }finally{await sql.unsafe("rollback");}
}
async function verifyScopedImportsAndMedia(){
 await sql.unsafe("begin");
 try{
  await sql.unsafe(`DO $scoped_import$
DECLARE
 auth_a uuid:=gen_random_uuid(); auth_b uuid:=gen_random_uuid(); t_a uuid; t_b uuid; w_a uuid; w_b uuid;
 media uuid; job uuid; foreign_job uuid; bad_job uuid; blocked boolean; result jsonb;
 suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
 q jsonb:='{"strand":"az_history","topic":"Test","kind":"single","prompt":"Scoped import test?","options":["A","B"],"answer":0}'::jsonb;
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(auth_a,'imp-a-'||suffix,'A') RETURNING id INTO t_a;
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(auth_b,'imp-b-'||suffix,'B') RETURNING id INTO t_b;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(t_a,'history','A',2027) RETURNING id INTO w_a;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(t_b,'history','B',2027) RETURNING id INTO w_b;
 INSERT INTO public.subject_media(workspace_id,title,original_filename,kind,mime_type,storage_path,size_bytes,status)
 VALUES(w_b,'Private map','map.png','image','image/png','subject-media/'||w_b||'/'||gen_random_uuid()||'.png',100,'ready') RETURNING id INTO media;
 blocked:=false;
 BEGIN INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,media_id) VALUES(w_a,'az_history','Test','single','Cross-workspace map','["A","B"]'::jsonb,'0'::jsonb,media);
 EXCEPTION WHEN check_violation OR foreign_key_violation THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign media accepted'; END IF;
 INSERT INTO public.subject_import_jobs(workspace_id,original_filename,storage_path,size_bytes,strand,topic,status)
 VALUES(w_a,'q.pdf','subject-imports/'||w_a||'/'||gen_random_uuid()||'.pdf',100,'az_history','Test','review') RETURNING id INTO job;
 INSERT INTO public.subject_import_jobs(workspace_id,original_filename,storage_path,size_bytes,strand,topic,status)
 VALUES(w_b,'q.pdf','subject-imports/'||w_b||'/'||gen_random_uuid()||'.pdf',100,'az_history','Test','review') RETURNING id INTO foreign_job;
 blocked:=false;
 BEGIN PERFORM public.commit_subject_import(w_b,foreign_job,auth_a,0,jsonb_build_array(q));
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign import accepted'; END IF;
 result:=public.commit_subject_import(w_a,job,auth_a,0,jsonb_build_array(q,q));
 IF result->>'inserted'<>'1' OR result->>'duplicates'<>'1' THEN RAISE EXCEPTION 'Import deduplication failed: %',result; END IF;
 result:=public.commit_subject_import(w_a,job,auth_a,0,jsonb_build_array(q));
 IF result->>'inserted'<>'1' OR (SELECT count(*) FROM public.subject_questions WHERE workspace_id=w_a)<>1 THEN RAISE EXCEPTION 'Import retry not idempotent'; END IF;
 INSERT INTO public.subject_import_jobs(workspace_id,original_filename,storage_path,size_bytes,strand,topic,status)
 VALUES(w_a,'bad.pdf','subject-imports/'||w_a||'/'||gen_random_uuid()||'.pdf',100,'az_history','Test','review') RETURNING id INTO bad_job;
 blocked:=false;
 BEGIN PERFORM public.commit_subject_import(w_a,bad_job,auth_a,0,jsonb_build_array(q||'{"prompt":"Should roll back"}'::jsonb,q||jsonb_build_object('prompt','Invalid media','mediaId',media)));
 EXCEPTION WHEN check_violation OR foreign_key_violation THEN blocked:=true; END;
 IF NOT blocked OR EXISTS(SELECT 1 FROM public.subject_questions WHERE workspace_id=w_a AND prompt='Should roll back') OR NOT EXISTS(SELECT 1 FROM public.subject_import_jobs WHERE id=bad_job AND status='review') THEN
   RAISE EXCEPTION 'Import batch was not atomic';
 END IF;
END $scoped_import$;`);
  pass("Scoped import authorization, duplicate prevention, atomic rollback and cross-workspace media protection");
 }finally{await sql.unsafe("rollback");}
}
async function verifyScopedOrganization(){
 await sql.unsafe("begin");
 try{
  await sql.unsafe(`DO $org_test$
DECLARE
 auth_a uuid:=gen_random_uuid(); auth_b uuid:=gen_random_uuid(); ta uuid; tb uuid; wa uuid; wb uuid; sa uuid; sb uuid;
 ga uuid; ca uuid; qa uuid; qb uuid; protected uuid; topic uuid; topic2 uuid; blocked boolean; items jsonb;
 suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(auth_a,'org-a-'||suffix,'A') RETURNING id INTO ta;
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(auth_b,'org-b-'||suffix,'B') RETURNING id INTO tb;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(ta,'history','A',2027) RETURNING id INTO wa;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(tb,'history','B',2027) RETURNING id INTO wb;
 sa:=public.create_subject_student(wa,auth_a,gen_random_uuid(),'A','Student','org-sa-'||suffix,repeat('a',64),'AAAA');
 sb:=public.create_subject_student(wb,auth_b,gen_random_uuid(),'B','Student','org-sb-'||suffix,repeat('b',64),'BBBB');
 INSERT INTO public.subject_groups(workspace_id,name) VALUES(wa,'Group A') RETURNING id INTO ga;
 blocked:=false;
 BEGIN INSERT INTO public.subject_group_members(workspace_id,group_id,student_id) VALUES(wa,ga,sb);
 EXCEPTION WHEN check_violation OR foreign_key_violation THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Cross-workspace group member accepted'; END IF;
 INSERT INTO public.subject_group_members(workspace_id,group_id,student_id) VALUES(wa,ga,sa);
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(wa,'az_history','Test Topic','single','A','["A","B"]','0') RETURNING id,topic_id INTO qa,topic;
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(wa,'az_history','test topic','single','A2','["A","B"]','0') RETURNING topic_id INTO topic2;
 IF topic IS DISTINCT FROM topic2 THEN RAISE EXCEPTION 'Topic normalization did not resolve canonical ID'; END IF;
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(wb,'az_history','Test','single','B','["A","B"]','0') RETURNING id INTO qb;
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,exam_only) VALUES(wa,'az_history','Test','single','Protected','["A","B"]','0',true) RETURNING id INTO protected;
 INSERT INTO public.subject_catalogs(workspace_id,title,visibility) VALUES(wa,'Catalog','assigned') RETURNING id INTO ca;
 IF public.subject_catalog_visible(wa,ca,sa) THEN RAISE EXCEPTION 'Unassigned catalog visible'; END IF;
 INSERT INTO public.subject_catalog_groups(workspace_id,catalog_id,group_id) VALUES(wa,ca,ga);
 IF NOT public.subject_catalog_visible(wa,ca,sa) OR public.subject_catalog_visible(wa,ca,sb) THEN RAISE EXCEPTION 'Catalog visibility violated'; END IF;
 PERFORM public.subject_catalog_add_item(wa,ca,auth_a,'question',qa);
 PERFORM public.subject_catalog_add_item(wa,ca,auth_a,'question',qa);
 items:=public.subject_catalog_page(wa,ca,sa,0,30);
 IF items->>'total'<>'1' THEN RAISE EXCEPTION 'Catalog duplicate item accepted'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_catalog_add_item(wa,ca,auth_a,'question',qb);
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign question accepted'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_catalog_add_item(wa,ca,auth_a,'question',protected);
 EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Protected exam question accepted in learner catalog'; END IF;
 UPDATE public.subject_groups SET archived_at=now() WHERE id=ga;
 IF public.subject_catalog_visible(wa,ca,sa) THEN RAISE EXCEPTION 'Archived group grants catalog access'; END IF;
 UPDATE public.subject_catalogs SET visibility='all' WHERE id=ca;
 IF NOT public.subject_catalog_visible(wa,ca,sa) THEN RAISE EXCEPTION 'Published catalog unavailable'; END IF;
 UPDATE public.subject_questions SET active=false WHERE id=qa;
 IF public.subject_catalog_page(wa,ca,sa,0,30)->>'total'<>'0' THEN RAISE EXCEPTION 'Archived question leaked'; END IF;
END $org_test$;`);
  pass("Scoped taxonomy normalization, group membership and catalog assignment/content isolation");
 }finally{await sql.unsafe("rollback");}
}
async function verifyScopedCommunication(){
 await sql.unsafe("begin");
 try{await sql.unsafe(`DO $comm$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); ta uuid; tb uuid; wa uuid; wb uuid; sa uuid; sb uuid; auth_sa uuid:=gen_random_uuid(); auth_sb uuid:=gen_random_uuid();
 th uuid; n uuid; g uuid; blocked boolean; suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(a,'comm-a-'||suffix,'A') RETURNING id INTO ta;
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(b,'comm-b-'||suffix,'B') RETURNING id INTO tb;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(ta,'history','A',2027) RETURNING id INTO wa;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(tb,'history','B',2027) RETURNING id INTO wb;
 sa:=public.create_subject_student(wa,a,auth_sa,'A','Student','comm-sa-'||suffix,repeat('a',64),'AAAA');
 sb:=public.create_subject_student(wb,b,auth_sb,'B','Student','comm-sb-'||suffix,repeat('b',64),'BBBB');
 th:=public.subject_send_message(wa,auth_sa,sa,null,'History question','Private question');
 PERFORM public.subject_send_message(wa,a,null,th,'','Teacher answer');
 blocked:=false;
 BEGIN PERFORM public.subject_send_message(wa,b,null,th,'','Foreign answer'); EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign teacher accessed correspondence'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_send_message(wa,auth_sb,sb,th,'','Foreign student'); EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign student accessed correspondence'; END IF;
 INSERT INTO public.subject_groups(workspace_id,name) VALUES(wa,'Group') RETURNING id INTO g;
 INSERT INTO public.subject_notifications(workspace_id,group_id,title,body) VALUES(wa,g,'Private notice','Test') RETURNING id INTO n;
 IF public.subject_notification_visible(wa,n,sa) THEN RAISE EXCEPTION 'Unassigned notice visible'; END IF;
 INSERT INTO public.subject_group_members(workspace_id,group_id,student_id) VALUES(wa,g,sa);
 IF NOT public.subject_notification_visible(wa,n,sa) OR public.subject_notification_visible(wa,n,sb) THEN RAISE EXCEPTION 'Notification visibility mismatch'; END IF;
 IF public.subject_notification_page(wa,sa,0,30)->>'unread'<>'1' THEN RAISE EXCEPTION 'Unread notification missing'; END IF;
 INSERT INTO public.subject_notification_reads(workspace_id,notification_id,student_id) VALUES(wa,n,sa);
 IF public.subject_notification_page(wa,sa,0,30)->>'unread'<>'0' THEN RAISE EXCEPTION 'Read marker failed'; END IF;
 IF NOT EXISTS(select 1 from public.subject_audit where workspace_id=wa and entity_type='subject_threads') THEN RAISE EXCEPTION 'Audit missing'; END IF;
END $comm$;`);pass("Private correspondence, group notification visibility and audit triggers");}finally{await sql.unsafe("rollback");}
}
async function verifyScopedOperations(){
 await sql.unsafe("begin");
 try{await sql.unsafe(`DO $ops$
DECLARE a uuid:=gen_random_uuid(); t uuid; w uuid; s uuid; q uuid; copy uuid; again uuid; report jsonb; blocked boolean;
suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(a,'ops-'||suffix,'A') RETURNING id INTO t;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(t,'history','A',2027) RETURNING id INTO w;
 s:=public.create_subject_student(w,a,gen_random_uuid(),'A','Student','ops-sa-'||suffix,repeat('a',64),'AAAA');
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(w,'az_history','Test','single','Test','["A","B"]','0') RETURNING id INTO q;
 INSERT INTO public.subject_attempts(workspace_id,question_id,student_id,submitted_answer,score) VALUES(w,q,s,'0',1),(w,q,s,'1',0);
 report:=public.subject_analytics(w,s,null,30,0,40);
 IF report->>'responses'<>'2' OR report->>'graded_questions'<>'1' THEN RAISE EXCEPTION 'Analytics counts invalid: %',report; END IF;
 UPDATE public.subject_questions SET active=false WHERE id=q;
 IF public.subject_trash_page(w,'question',0,40)->>'total'<>'1' THEN RAISE EXCEPTION 'Archived question missing'; END IF;
 copy:=public.subject_restore_content(w,a,'question',q);
 again:=public.subject_restore_content(w,a,'question',q);
 IF copy=q OR copy<>again OR NOT EXISTS(select 1 from public.subject_questions where id=copy and active) OR NOT EXISTS(select 1 from public.subject_questions where id=q and not active) THEN RAISE EXCEPTION 'Non-idempotent restore'; END IF;
 IF (select count(*) from public.subject_attempts where question_id=q)<>2 THEN RAISE EXCEPTION 'Historical results changed'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_restore_content(w,gen_random_uuid(),'question',q); EXCEPTION WHEN raise_exception THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Unauthorized restore';END IF;
 IF public.subject_monitor_page(w,'all',0,40)->>'total'<>'0' THEN RAISE EXCEPTION 'Unexpected monitor entries'; END IF;
END $ops$;`);pass("Full scoped analytics, immutable archive restore and monitor queries");}finally{await sql.unsafe("rollback");}
}
async function verifyScopedBackup(){
 await sql.unsafe("begin");
 try{await sql.unsafe(`DO $backup_test$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); ta uuid; tb uuid; wa uuid; wb uuid; q uuid; snap jsonb; report jsonb; blocked boolean;
suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(a,'backup-a-'||suffix,'A') RETURNING id INTO ta;
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(b,'backup-b-'||suffix,'B') RETURNING id INTO tb;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(ta,'history','A',2027) RETURNING id INTO wa;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(tb,'history','B',2027) RETURNING id INTO wb;
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(wa,'az_history','Test','single','Test','["A","B"]','0') RETURNING id INTO q;
 snap:=public.subject_backup_snapshot(wa,a);
 IF jsonb_array_length(snap->'tables'->'subject_questions')<>1 OR snap->'tables'?'students' THEN RAISE EXCEPTION 'Invalid scoped snapshot'; END IF;
 DELETE FROM public.subject_questions WHERE id=q;
 report:=public.subject_backup_restore(wa,a,snap);
 IF report->>'inserted'<>'1' OR NOT EXISTS(select 1 from public.subject_questions where id=q and workspace_id=wa) THEN RAISE EXCEPTION 'Missing content not restored: %',report;END IF;
 report:=public.subject_backup_restore(wa,a,snap);
 IF report->>'inserted'<>'0' THEN RAISE EXCEPTION 'Restore not idempotent'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_backup_restore(wb,b,snap); EXCEPTION WHEN raise_exception THEN blocked:=true;END;
 IF NOT blocked THEN RAISE EXCEPTION 'Cross-workspace restore accepted';END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_backup_snapshot(wa,b); EXCEPTION WHEN raise_exception THEN blocked:=true;END;
 IF NOT blocked THEN RAISE EXCEPTION 'Foreign teacher snapshot accepted';END IF;
END $backup_test$;`);pass("Scoped backup isolation, missing content recovery and idempotence");}finally{await sql.unsafe("rollback");}
}
async function verifyScopedLegacyFence(){
 await sql.unsafe("begin");
 try{
 const [teacher]=await sql`insert into public.subject_teachers(auth_user_id,username,display_name) values(gen_random_uuid(),'fence-'||substring(replace(gen_random_uuid()::text,'-','') from 1 for 12),'Fence') returning auth_user_id`;
 const [legacy]=await sql`insert into public.questions(question_type,prompt,context_kind,status) values('single_choice','Legacy fence fixture','none','active') returning id`;
 await sql`select set_config('request.jwt.claim.sub',${teacher.auth_user_id},true),set_config('request.jwt.claims',${JSON.stringify({sub:teacher.auth_user_id,role:'authenticated'})},true)`;
 await sql.unsafe("set local role authenticated");
 const [identity]=await sql`select public.is_scoped_identity() as scoped`;
 const rows=await sql`select id from public.questions where id=${legacy.id}`;
 if(!identity.scoped||rows.length)throw new Error("Restricted identity could access legacy question data.");
 await sql.unsafe("reset role");
 pass("Direct legacy PostgREST/RLS access fenced for scoped identities");
 }finally{await sql.unsafe("rollback");}
}
async function verifySelfExams(){
 await sql.unsafe("begin");
 try{await sql.unsafe(`DO $self_exam$
DECLARE a uuid:=gen_random_uuid(); t uuid; w uuid; sa uuid; sb uuid; auth_a uuid:=gen_random_uuid(); auth_b uuid:=gen_random_uuid(); q uuid; protected uuid; ex uuid:=gen_random_uuid(); attempt uuid; again uuid; blocked boolean; result public.subject_exam_attempts; snap jsonb;
suffix text:=substring(replace(gen_random_uuid()::text,'-','') from 1 for 12);
BEGIN
 INSERT INTO public.subject_teachers(auth_user_id,username,display_name) VALUES(a,'self-'||suffix,'A') RETURNING id INTO t;
 INSERT INTO public.subject_workspaces(teacher_id,subject,title,curriculum_year) VALUES(t,'history','A',2027) RETURNING id INTO w;
 sa:=public.create_subject_student(w,a,auth_a,'A','Student','self-a-'||suffix,repeat('a',64),'AAAA');
 sb:=public.create_subject_student(w,a,auth_b,'B','Student','self-b-'||suffix,repeat('b',64),'BBBB');
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(w,'az_history','Test','single','Practice','["A","B"]','0') RETURNING id INTO q;
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key) VALUES(w,'az_history','Imported Test','single','Other topic','["A","B"]','0');
 INSERT INTO public.subject_questions(workspace_id,strand,topic,kind,prompt,options,answer_key,exam_only) VALUES(w,'az_history','Test','single','Protected','["A","B"]','0',true) RETURNING id INTO protected;
 attempt:=public.generate_subject_self_exam(w,sa,auth_a,ex,1,30,'az_history','Test',array['single'],'all');
 again:=public.generate_subject_self_exam(w,sa,auth_a,ex,1,30,'az_history','Test',array['single'],'all');
 IF attempt<>again OR NOT EXISTS(select 1 from public.subject_exams where id=ex and question_ids=array[q] and self_student_id=sa) THEN RAISE EXCEPTION 'Private exam selection or retry failed'; END IF;
 blocked:=false;
 BEGIN PERFORM public.subject_exam_start(w,ex,sb); EXCEPTION WHEN raise_exception THEN blocked:=true;END;
 IF NOT blocked THEN RAISE EXCEPTION 'Other learner started private exam';END IF;
 blocked:=false;
 BEGIN PERFORM public.generate_subject_self_exam(w,sa,auth_b,gen_random_uuid(),1,30,'','',array['single'],'all'); EXCEPTION WHEN raise_exception THEN blocked:=true;END;
 IF NOT blocked THEN RAISE EXCEPTION 'Impersonation accepted';END IF;
 PERFORM public.subject_exam_save(w,attempt,sa,q,'0');
 result:=public.subject_exam_finish(w,attempt,sa,false);
 IF result.grades->>q::text<>'1' THEN RAISE EXCEPTION 'Incorrect personal grading';END IF;
 blocked:=false;
 BEGIN PERFORM public.generate_subject_self_exam(w,sa,auth_a,gen_random_uuid(),1,30,'','Test',array['single'],'unanswered'); EXCEPTION WHEN raise_exception THEN blocked:=true;END;
 IF NOT blocked THEN RAISE EXCEPTION 'Already answered question included';END IF;
 snap:=public.subject_backup_snapshot(w,a);
 IF jsonb_array_length(snap->'tables'->'subject_exams')<>0 THEN RAISE EXCEPTION 'Private learner exam in content backup';END IF;
END $self_exam$;`);pass("Self exam random selection, protected bank, ownership, grading, retry and backup isolation");}finally{await sql.unsafe("rollback");}
}
try {
  await verifySchemaSecurity();
  await verifySelfExams();
  const [subjectReady]=await sql`select public.subject_runtime_ready() as ready`;
  if(subjectReady?.ready!==true)throw new Error("Subject readiness failed");
  await verifyScopedLegacyFence();
  await verifyScopedBackup();
  await verifyScopedOperations();
  await verifyScopedCommunication();
  await verifyScopedOrganization();
  await verifyScopedImportsAndMedia();
  await verifyPlatformSubjects();
  await verifySubjectStudentAccounts();
  await verifySubjectLearning();
  await verifySubjectExams();
  await verifySubjectIsolation();
  await verifyIdempotentEventRestore();
  await verifyLessonRestoreRpc();
  await verifyPerformance();

  if (failures.length) {
    throw new Error(
      `Acceptance suite failed with ${failures.length} issue(s).\n- ${failures.join(
        "\n- ",
      )}`,
    );
  }

  console.log("Database security/performance acceptance passed.");
} finally {
  await sql.end({ timeout: 5 });
}
