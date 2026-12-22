<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $table = fn (string $name, Closure $columns) => Schema::create($name, function (Blueprint $t) use ($columns) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $columns($t);
            $t->timestamps();
        });

        $table('memories', function (Blueprint $t) {
            $t->string('kind'); // identity | fact | preference
            $t->string('scope')->default('company'); // company | department | agent | project
            $t->text('content');
            $t->text('keywords')->nullable();
            $t->unsignedTinyInteger('importance')->default(3);
            $t->boolean('pinned')->default(false);
            $t->foreignId('source_message_id')->nullable()->constrained('messages')->nullOnDelete();
            // A memory is current while superseded_at is empty.
            $t->timestamp('superseded_at')->nullable();
            $t->foreignId('superseded_by')->nullable()->constrained('memories')->nullOnDelete();
        });
        $table('events', function (Blueprint $t) {
            $t->text('content');
        });
        $table('documents', function (Blueprint $t) {
            $t->string('name');
            $t->unsignedInteger('part');
            $t->text('content');
        });

        foreach (['memories', 'events', 'documents'] as $name) {
            $match = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::bigint";
            DB::statement("ALTER TABLE $name ENABLE ROW LEVEL SECURITY");
            DB::statement("ALTER TABLE $name FORCE ROW LEVEL SECURITY");
            DB::statement("CREATE POLICY workspace_isolation ON $name USING ($match) WITH CHECK ($match)");
        }

        DB::unprepared("CREATE OR REPLACE FUNCTION events_are_append_only() RETURNS trigger LANGUAGE plpgsql AS \$\$
            BEGIN RAISE EXCEPTION 'events are append-only'; END \$\$;
            CREATE TRIGGER events_append_only BEFORE UPDATE OR DELETE ON events
            FOR EACH ROW EXECUTE FUNCTION events_are_append_only();");
    }
};
