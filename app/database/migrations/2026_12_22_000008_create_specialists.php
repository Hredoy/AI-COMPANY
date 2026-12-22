<?php

use App\Services\Specialists;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('specialists', function (Blueprint $t) {
            $t->id();
            $t->foreignId('workspace_id')->constrained();
            $t->string('key', 80);
            $t->string('name', 60);
            $t->string('purpose', 500);
            $t->text('instructions');
            $t->string('created_by');
            $t->timestamps();
            $t->unique(['workspace_id', 'key']);
        });
        $match = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::bigint";
        DB::statement('ALTER TABLE specialists ENABLE ROW LEVEL SECURITY');
        DB::statement('ALTER TABLE specialists FORCE ROW LEVEL SECURITY');
        DB::statement("CREATE POLICY workspace_isolation ON specialists USING ($match) WITH CHECK ($match)");
        Schema::table('messages', fn (Blueprint $t) => $t->foreignId('specialist_id')->nullable()->constrained('specialists')->nullOnDelete());

        foreach (DB::table('workspaces')->pluck('id') as $id) {
            DB::select("select set_config('app.workspace_id', ?, true)", [(string) $id]);
            Specialists::seed((int) $id);
        }
    }
};
