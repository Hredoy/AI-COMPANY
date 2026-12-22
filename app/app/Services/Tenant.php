<?php

namespace App\Services;

use App\Models\Workspace;
use Illuminate\Support\Facades\DB;

/** Sets the workspace that PostgreSQL row-level security filters on. */
class Tenant
{
    private static ?int $id = null;

    public static function set(?int $id): void
    {
        self::$id = $id;
        DB::select("select set_config('app.workspace_id', ?, false)", [(string) $id]);
    }

    public static function id(): ?int
    {
        return self::$id;
    }

    public static function run(int $id, callable $work): mixed
    {
        $before = self::$id;
        self::set($id);
        try {
            return $work();
        } finally {
            self::set($before);
        }
    }

    public static function eachWorkspace(callable $work): void
    {
        foreach (Workspace::query()->orderBy('id')->get() as $workspace) {
            self::run($workspace->id, fn () => $work($workspace));
        }
    }
}
