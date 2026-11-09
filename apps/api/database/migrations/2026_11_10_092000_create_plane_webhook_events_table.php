<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('plane_webhook_events', function (Blueprint $t) {
            $t->id();
            $t->string('delivery_id', 80)->unique();
            $t->string('event', 60)->nullable();
            $t->string('entity_id', 80)->nullable();
            $t->string('plane_project', 80)->nullable();
            $t->string('status', 12)->default('received');
            $t->string('error', 300)->nullable();
            $t->timestampTz('created_at')->useCurrent();
        });
        DB::statement("ALTER TABLE plane_webhook_events ADD CONSTRAINT plane_webhook_events_status_check CHECK (status IN ('received','processed','ignored','unmapped','failed'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('plane_webhook_events');
    }
};
