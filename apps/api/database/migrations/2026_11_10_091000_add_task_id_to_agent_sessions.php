<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('agent_sessions', function (Blueprint $t) {
            $t->foreignUuid('task_id')->nullable()->after('repository_id')->constrained('tasks');
            $t->index('task_id');
        });
    }

    public function down(): void
    {
        Schema::table('agent_sessions', function (Blueprint $t) {
            $t->dropConstrainedForeignId('task_id');
        });
    }
};
