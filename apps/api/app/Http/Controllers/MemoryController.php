<?php

namespace App\Http\Controllers;

use App\Models\ApprovalRequest;
use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\MemoryUsage;
use App\Models\Project;
use App\Services\Memory\MemoryIndexer;
use App\Services\Memory\MemoryRetriever;
use App\Services\Memory\MemoryService;
use App\Services\Memory\NoteUnavailableException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class MemoryController extends Controller
{
    public function __construct(private readonly MemoryService $memory) {}

    public function index(Request $request, MemoryIndexer $indexer, MemoryRetriever $retriever): JsonResponse
    {
        $f = $request->validate([
            'kind' => ['nullable', Rule::in(['lesson', 'decision', 'outcome'])],
            'status' => ['nullable', Rule::in(['unreviewed', 'proposed', 'approved', 'rejected'])],
            'project' => ['nullable', 'string', 'max:100'],
            'q' => ['nullable', 'string'],
            'limit' => ['nullable', 'integer'],
        ]);
        $indexer->syncIfStale();

        $q = MemoryRecord::query()->leftJoin('projects', 'projects.id', '=', 'memory_records.project_id')
            ->select('memory_records.*', 'projects.key as project_key');
        if (! empty($f['kind'])) {
            $q->where('memory_records.kind', $f['kind']);
        }
        if (! empty($f['status'])) {
            $q->where('memory_records.status', $f['status']);
        }
        if (isset($f['project']) && $f['project'] !== '') {
            $q->where('projects.key', $f['project']);
        }
        if (isset($f['q']) && trim($f['q']) !== '') {
            $ts = $retriever->buildQuery($f['q']);
            if ($ts === null) {
                return response()->json(['data' => []]);
            }
            $q->whereRaw("memory_records.search @@ websearch_to_tsquery('simple', ?)", [$ts]);
        }
        $limit = max(1, min((int) ($f['limit'] ?? 50), 200));
        $rows = $q->orderByDesc('memory_records.created_at')->orderBy('memory_records.id')->limit($limit)->get();

        return response()->json(['data' => $rows->map(fn ($r) => $this->present($r))->all()]);
    }

    public function graph(MemoryIndexer $indexer, \App\Services\Memory\LinkGraph $graph): JsonResponse
    {
        $indexer->syncIfStale();

        return response()->json($graph->build());
    }

    public function show(string $id): JsonResponse
    {
        $row = Str::isUuid($id) ? $this->find($id) : null;
        if ($row === null) {
            return $this->notFound();
        }
        $usages = MemoryUsage::where('memory_record_id', $row->id)->orderByDesc('created_at')->limit(50)
            ->get(['subject_type', 'subject_id', 'employee_id', 'created_at'])
            ->map(fn ($u) => [
                'subject_type' => $u->subject_type, 'subject_id' => $u->subject_id,
                'employee_id' => $u->employee_id, 'created_at' => $u->created_at,
            ])->all();

        return response()->json(['data' => $this->present($row) + ['usages' => $usages]]);
    }

    public function store(Request $request): JsonResponse
    {
        $v = $request->validate([
            'kind' => ['required', Rule::in(['lesson', 'decision', 'outcome'])],
            'title' => ['required', 'string', 'max:200'],
            'body' => ['required', 'string', 'max:20000'],
            'scope' => ['required', Rule::in(['org', 'project', 'employee'])],
            'project' => ['required_if:scope,project', 'nullable', 'string', 'max:100'],
            'employee' => ['required_if:scope,employee', 'nullable', 'string', 'max:50'],
        ]);
        $spec = [
            'kind' => $v['kind'], 'title' => $v['title'], 'body' => $v['body'], 'scope' => $v['scope'],
            'ceo' => true, 'confidence' => 1.0, 'created_by' => 'ceo:'.$request->user()->id,
        ];
        if ($v['scope'] === 'project') {
            $p = Project::where('key', $v['project'])->first();
            if ($p === null) {
                return $this->invalid('project', 'Unknown project.');
            }
            $spec['project_id'] = $p->id;
        } elseif ($v['scope'] === 'employee') {
            $e = Employee::where('employee_id', $v['employee'])->first();
            if ($e === null) {
                return $this->invalid('employee', 'Unknown employee.');
            }
            $spec['employee_id'] = $e->id;
        }
        $note = $this->memory->capture($spec);
        if ($note === null) {
            return response()->json(['error' => ['code' => 'capture_failed', 'message' => 'The note could not be saved.']], 422);
        }

        return response()->json(['data' => $this->present($this->find($note->id))], 201);
    }

    public function approve(Request $request, string $id): JsonResponse
    {
        return $this->decide($request, $id, true);
    }

    public function reject(Request $request, string $id): JsonResponse
    {
        return $this->decide($request, $id, false);
    }

    private function decide(Request $request, string $id, bool $approve): JsonResponse
    {
        $row = Str::isUuid($id) ? $this->find($id) : null;
        if ($row === null) {
            return $this->notFound();
        }
        $req = $row->status === 'proposed' && $row->approval_request_id ? ApprovalRequest::find($row->approval_request_id) : null;
        if ($req === null || $req->status !== 'pending') {
            return $this->notPending();
        }
        try {
            $ok = $approve ? $this->memory->approve($req, $request->user()) : $this->memory->reject($req, $request->user());
        } catch (NoteUnavailableException $e) {
            return $e->toJsonResponse();
        }
        if (! $ok) {
            return $this->notPending();
        }
        // MemoryService returns true only for the call that moved the request out of pending: one row per decision.
        \App\Services\Audit::approval($req, $approve ? 'approve' : 'reject', $request->user()->id);

        return response()->json(['data' => $this->present($this->find($id))]);
    }

    private function find(string $id): ?MemoryRecord
    {
        return MemoryRecord::query()->leftJoin('projects', 'projects.id', '=', 'memory_records.project_id')
            ->select('memory_records.*', 'projects.key as project_key')
            ->where('memory_records.id', $id)->first();
    }

    private function present(MemoryRecord $r): array
    {
        return [
            'id' => $r->id, 'kind' => $r->kind, 'scope' => $r->scope, 'scope_id' => $r->scope_id,
            'project_key' => $r->project_key ?? null, 'status' => $r->status, 'title' => $r->title, 'body' => $r->body,
            'confidence' => $r->confidence, 'source_refs' => $r->source_refs ?? [], 'created_by' => $r->created_by,
            'path' => $r->path, 'approval_request_id' => $r->approval_request_id, 'broken' => (bool) $r->broken,
            'created_at' => $r->created_at,
        ];
    }

    private function notFound(): JsonResponse
    {
        return response()->json(['error' => ['code' => 'not_found', 'message' => 'Memory note not found.']], 404);
    }

    private function notPending(): JsonResponse
    {
        return response()->json(['error' => ['code' => 'not_pending', 'message' => 'This note has no pending request.']], 409);
    }

    private function invalid(string $field, string $msg): JsonResponse
    {
        return response()->json(['error' => ['code' => 'validation_failed', 'message' => $msg, 'details' => [$field => [$msg]]]], 422);
    }
}
