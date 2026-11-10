<?php

namespace App\Http\Controllers;

use App\Models\Project;
use App\Models\ProjectRepository;
use App\Services\Audit;
use App\Services\CodeGraph\CodeIndexer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class CodeGraphController extends Controller
{
    public function index(Request $request, Project $project, CodeIndexer $indexer): JsonResponse
    {
        $repos = ProjectRepository::where('project_id', $project->id)->whereNotNull('local_path')->get();
        $files = 0;
        $symbols = 0;
        $problems = [];
        foreach ($repos as $repo) {
            try {
                $r = $indexer->index($repo);
                $files += $r['files'];
                $symbols += $r['symbols'];
            } catch (\InvalidArgumentException|\RuntimeException $e) {
                $problems[] = ['repository' => $repo->full_name, 'message' => $e->getMessage()];
            }
        }
        Audit::record('code.index', $project, 'allowed', ['repositories' => $repos->count(), 'files' => $files, 'symbols' => $symbols, 'problems' => count($problems)], $request->user()->id);

        return response()->json(['data' => ['repositories' => $repos->count(), 'files' => $files, 'symbols' => $symbols, 'problems' => $problems]]);
    }

    public function search(Request $request, Project $project): JsonResponse
    {
        $q = trim((string) $request->validate(['q' => ['required', 'string', 'max:100']])['q']);
        if ($q === '') {
            return response()->json(['error' => ['code' => 'validation_failed', 'message' => 'Type something to search for.', 'details' => ['q' => ['Required.']]]], 422);
        }
        $lower = mb_strtolower($q);
        $like = '%'.addcslashes($lower, '\\%_').'%';
        $prefix = addcslashes($lower, '\\%_').'%';

        $rows = DB::table('code_symbols as s')
            ->join('code_files as f', 'f.id', '=', 's.file_id')
            ->join('project_repositories as r', 'r.id', '=', 'f.repository_id')
            ->where('r.project_id', $project->id)
            ->where(fn ($w) => $w->whereRaw('lower(s.name) like ?', [$like])->orWhereRaw('lower(f.path) like ?', [$like]))
            ->selectRaw('s.name, s.kind, s.line, f.path, f.language, r.full_name as repository')
            ->orderByRaw('case when lower(s.name) = ? then 0 when lower(s.name) like ? then 1 when lower(s.name) like ? then 2 else 3 end', [$lower, $prefix, $like])
            ->orderBy('s.name')->orderBy('f.path')->orderBy('s.line')
            ->limit(50)->get();

        return response()->json(['data' => $rows->map(fn ($r) => [
            'name' => $r->name, 'kind' => $r->kind, 'line' => (int) $r->line, 'path' => $r->path, 'language' => $r->language, 'repository' => $r->repository,
        ])->all()]);
    }
}
