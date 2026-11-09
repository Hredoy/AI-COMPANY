<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('budget_spend_entries', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $t->string('idempotency_key', 120);
            $t->unsignedBigInteger('cents');
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['project_id', 'idempotency_key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('budget_spend_entries');
    }
};
