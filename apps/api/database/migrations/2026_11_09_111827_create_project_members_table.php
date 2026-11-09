<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_members', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $t->foreignUuid('employee_id')->constrained('employees')->cascadeOnDelete();
            $t->string('role', 40)->default('contributor');
            $t->timestamps();
            $t->unique(['project_id', 'employee_id']);
            $t->index('employee_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_members');
    }
};
