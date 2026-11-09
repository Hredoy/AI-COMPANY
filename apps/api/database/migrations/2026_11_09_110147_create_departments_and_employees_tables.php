<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('departments', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('key', 50)->unique();
            $t->string('name', 120);
            $t->string('status', 10)->default('active');
            $t->timestamps();
        });
        DB::statement("ALTER TABLE departments ADD CONSTRAINT departments_status_check CHECK (status IN ('active','inactive'))");

        Schema::create('employees', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('employee_id', 20)->unique();
            $t->string('name', 120);
            $t->string('role', 120);
            $t->foreignUuid('department_id')->constrained('departments');
            $t->string('seniority', 16)->default('mid');
            $t->string('status', 10)->default('pending');
            $t->uuid('template_id')->nullable();
            $t->uuid('manager_id')->nullable()->index();
            $t->unsignedBigInteger('budget_limit_cents')->default(0);
            $t->timestamps();
            $t->index(['department_id', 'status']);
        });
        DB::statement("ALTER TABLE employees ADD CONSTRAINT employees_status_check CHECK (status IN ('pending','active','inactive'))");
        DB::statement('ALTER TABLE employees ADD CONSTRAINT employees_manager_fk FOREIGN KEY (manager_id) REFERENCES employees(id) ON DELETE SET NULL');
        DB::statement('ALTER TABLE employees ADD CONSTRAINT employees_no_self_manager CHECK (manager_id IS NULL OR manager_id <> id)');
    }

    public function down(): void
    {
        Schema::dropIfExists('employees');
        Schema::dropIfExists('departments');
    }
};
