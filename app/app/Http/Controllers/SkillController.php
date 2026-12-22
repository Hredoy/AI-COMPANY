<?php

namespace App\Http\Controllers;

use App\Models\SkillVersion;
use App\Models\Workspace;
use App\Services\Skills;
use App\Services\SkillTests;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class SkillController extends Controller
{
    public function index()
    {
        return array_map(fn (string $key) => [
            'key' => $key,
            'active' => Skills::active($key),
            'cases' => count(SkillTests::cases($key)),
            'versions' => SkillVersion::where('skill', $key)->orderByDesc('version')->limit(20)
                ->get(['id', 'version', 'content', 'hash', 'reason', 'status', 'previous_id', 'test_status', 'test_report']),
        ], Skills::KEYS);
    }

    public function store(Request $request, string $skill)
    {
        $content = $request->validate(['content' => ['required', 'string', 'max:'.Skills::MAX_CHARS]])['content'];

        return response()->json(Skills::propose($skill, $content, 'Written by you.')->only('id', 'version'), 201);
    }

    public function test(Request $request, int $version)
    {
        abort_if(Workspace::findOrFail($request->user()->workspace_id)->killed, 423, 'The kill switch is on.');
        DB::transaction(function () use ($version) {
            DB::select('select pg_advisory_xact_lock(1)');
            SkillTests::start(SkillVersion::findOrFail($version));
        });

        return ['ok' => true];
    }

    public function approve(Request $request, int $version)
    {
        Skills::approve($version, $request->validate(['hash' => ['required', 'string', 'size:64']])['hash']);

        return ['ok' => true];
    }

    public function rollback(string $skill)
    {
        Skills::rollback($skill);

        return ['ok' => true];
    }
}
