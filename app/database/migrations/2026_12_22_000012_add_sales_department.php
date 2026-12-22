<?php

use App\Services\Setup;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        [$name, $instructions] = Setup::AGENTS['sales'];
        foreach (DB::table('workspaces')->pluck('id') as $id) {
            DB::select("select set_config('app.workspace_id', ?, true)", [(string) $id]);
            DB::table('agents')->insertOrIgnore([
                'workspace_id' => $id, 'key' => 'sales', 'name' => $name, 'instructions' => $instructions,
                'created_at' => now(), 'updated_at' => now(),
            ]);
        }
    }
};
