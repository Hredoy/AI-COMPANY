<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('memories', function (Blueprint $t) {
            // The model writes the wording, so a proposal is unused until Emon approves it.
            $t->timestamp('approved_at')->nullable();
            $t->foreignId('replaces_id')->nullable()->constrained('memories')->nullOnDelete();
        });

        // Rows typed in by hand are Emon's own words. RLS hides rows until a workspace is set.
        foreach (DB::table('workspaces')->pluck('id') as $id) {
            DB::select("select set_config('app.workspace_id', ?, true)", [(string) $id]);
            DB::statement('update memories set approved_at = created_at where source_message_id is null');
        }
    }
};
