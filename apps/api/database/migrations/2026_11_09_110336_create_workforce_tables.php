<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('employee_templates', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('key', 80)->unique();
            $t->string('role', 120);
            $t->string('department_key', 50);
            $t->string('id_prefix', 10);
            $t->string('default_seniority', 16)->default('mid');
            $t->text('job_description');
            $t->jsonb('default_skills');
            $t->jsonb('default_tools');
            $t->jsonb('kpis');
            $t->string('model_profile', 40)->default('standard');
            $t->string('permission_profile', 40)->default('standard');
            $t->unsignedInteger('est_monthly_cost_cents')->default(0);
            $t->text('system_prompt');
            $t->timestamps();
        });
        DB::statement('ALTER TABLE employees ADD CONSTRAINT employees_template_fk FOREIGN KEY (template_id) REFERENCES employee_templates(id) ON DELETE SET NULL');

        Schema::create('employee_prompts', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('employee_id')->constrained('employees')->cascadeOnDelete();
            $t->unsignedInteger('version');
            $t->text('prompt');
            $t->string('status', 12);
            $t->uuid('proposed_by')->nullable();
            $t->uuid('approved_by')->nullable();
            $t->timestamps();
            $t->unique(['employee_id', 'version']);
        });
        DB::statement("ALTER TABLE employee_prompts ADD CONSTRAINT employee_prompts_status_check CHECK (status IN ('proposed','approved','superseded','rejected'))");

        Schema::create('employee_skills', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('employee_id')->constrained('employees')->cascadeOnDelete();
            $t->string('skill', 80);
            $t->unsignedSmallInteger('score')->nullable(); // evidence-based; null until measured
            $t->unsignedInteger('evidence_count')->default(0);
            $t->timestamps();
            $t->unique(['employee_id', 'skill']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('employee_skills');
        Schema::dropIfExists('employee_prompts');
        DB::statement('ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_template_fk');
        Schema::dropIfExists('employee_templates');
    }
};
