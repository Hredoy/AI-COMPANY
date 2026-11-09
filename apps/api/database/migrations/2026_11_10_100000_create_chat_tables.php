<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('conversations', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('kind', 10)->default('direct');
            $t->foreignUuid('employee_id')->constrained('employees');
            $t->uuid('created_by')->nullable();
            $t->timestamps();
            $t->unique(['kind', 'employee_id']);
        });

        Schema::create('conversation_messages', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignUuid('conversation_id')->constrained('conversations')->cascadeOnDelete();
            $t->unsignedInteger('seq');
            $t->string('author_type', 10);
            $t->string('author_id', 64)->nullable();
            $t->text('body');
            $t->string('source', 10);
            $t->string('status', 6)->default('ok');
            $t->string('error', 300)->nullable();
            $t->unsignedInteger('cost_cents')->default(0);
            $t->timestampTz('created_at')->useCurrent();
            $t->unique(['conversation_id', 'seq']);
        });
        DB::statement("ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_author_check CHECK (author_type IN ('ceo','employee','system'))");
        DB::statement("ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_source_check CHECK (source IN ('human','model','simulated'))");
        DB::statement("ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_status_check CHECK (status IN ('ok','failed'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('conversation_messages');
        Schema::dropIfExists('conversations');
    }
};
