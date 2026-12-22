<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Only the name changes; the agent key and message role stay "jarvis". RLS needs the workspace set.
        foreach (DB::table('workspaces')->pluck('id') as $id) {
            DB::select("select set_config('app.workspace_id', ?, true)", [(string) $id]);
            DB::update("update agents set name = 'Payel', instructions = replace(instructions, 'JARVIS', 'Payel') where key = 'jarvis'");
        }
    }
};
