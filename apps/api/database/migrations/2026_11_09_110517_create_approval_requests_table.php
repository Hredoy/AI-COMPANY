<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('approval_requests', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('type', 40)->index();
            $t->jsonb('payload');
            $t->string('status', 10)->default('pending')->index();
            $t->uuid('subject_id')->nullable()->index();
            $t->uuid('requested_by')->nullable();
            $t->string('requested_by_type', 10)->default('user');
            $t->uuid('decided_by')->nullable();
            $t->timestampTz('decided_at')->nullable();
            $t->string('idempotency_key', 100)->nullable()->unique();
            $t->timestamps();
        });
        DB::statement("ALTER TABLE approval_requests ADD CONSTRAINT approval_requests_status_check CHECK (status IN ('pending','approved','rejected'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('approval_requests');
    }
};
