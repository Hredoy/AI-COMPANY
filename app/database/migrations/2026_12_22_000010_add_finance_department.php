<?php

use App\Services\Setup;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Empty means the whole company; a name keeps a memory to that department's team.
        Schema::table('memories', fn (Blueprint $t) => $t->string('department')->nullable());

        [$name, $instructions] = Setup::AGENTS['cfo'];
        foreach (DB::table('workspaces')->pluck('id') as $id) {
            DB::select("select set_config('app.workspace_id', ?, true)", [(string) $id]);
            DB::table('agents')->insertOrIgnore([
                'workspace_id' => $id, 'key' => 'cfo', 'name' => $name, 'instructions' => $instructions,
                'created_at' => now(), 'updated_at' => now(),
            ]);
        }
    }
};
