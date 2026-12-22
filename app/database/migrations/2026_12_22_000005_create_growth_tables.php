<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('skill_versions', function (Blueprint $t) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $t->string('skill');
            $t->unsignedInteger('version');
            $t->text('content');
            $t->string('hash', 64);
            $t->text('reason')->nullable();
            $t->string('status'); // proposed | active | retired
            // The version that was active before this one, for rollback.
            $t->foreignId('previous_id')->nullable()->constrained('skill_versions');
            $t->string('test_status')->nullable(); // running | passed | failed
            $t->text('test_report')->nullable();
            $t->timestamps();
            $t->unique(['workspace_id', 'skill', 'version']);
        });
        $match = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::bigint";
        DB::statement('ALTER TABLE skill_versions ENABLE ROW LEVEL SECURITY');
        DB::statement('ALTER TABLE skill_versions FORCE ROW LEVEL SECURITY');
        DB::statement("CREATE POLICY workspace_isolation ON skill_versions USING ($match) WITH CHECK ($match)");

        Schema::table('runs', fn (Blueprint $t) => $t->jsonb('meta')->nullable());
        // A merge proposal replaces two memories.
        Schema::table('memories', fn (Blueprint $t) => $t->foreignId('merges_id')->nullable()->constrained('memories')->nullOnDelete());
    }
};
