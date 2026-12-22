<?php

namespace App\Http\Controllers;

use App\Models\Document;
use App\Models\Memory;
use App\Models\Message;
use App\Services\Audit;
use App\Services\Memories;
use App\Services\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class MemoryController extends Controller
{
    public function index(Request $request)
    {
        $search = trim((string) $request->query('q'));

        return [
            'pending' => Memories::pending()->orderBy('id')->get()->map(fn (Memory $m) => [
                'id' => $m->id, 'content' => $m->content, 'kind' => $m->kind,
                'said' => Message::find($m->source_message_id)?->text,
                'replaces' => Memory::whereIn('id', array_filter([$m->replaces_id, $m->merges_id]))->orderBy('id')->pluck('content')->implode(' | ') ?: null,
            ]),
            'memories' => ($request->boolean('old') ? Memory::whereNotNull('approved_at') : Memories::current())
                ->when($search !== '', fn ($q) => $q->whereRaw("(content || ' ' || coalesce(keywords, '')) ilike ?", ['%'.addcslashes($search, '%_\\').'%']))
                ->orderByDesc('pinned')->orderByDesc('id')->limit(200)
                ->get(['id', 'kind', 'department', 'content', 'importance', 'pinned', 'source_message_id', 'superseded_at', 'superseded_by', 'created_at']),
            'documents' => Document::select('name', DB::raw('count(*) as parts'))->groupBy('name')->orderBy('name')->get(),
        ];
    }

    public function store(Request $request)
    {
        return response()->json(Memories::save($this->input($request))->only('id'), 201);
    }

    public function approve(int $memory)
    {
        Memories::approve(Memories::pending()->findOrFail($memory));

        return ['ok' => true];
    }

    /** Correcting never overwrites: it adds a new memory that supersedes the old one. */
    public function correct(Request $request, int $memory)
    {
        $old = Memories::current()->findOrFail($memory);

        return response()->json(Memories::save($this->input($request, $old), $old)->only('id'), 201);
    }

    public function pin(int $memory)
    {
        $memory = Memories::current()->findOrFail($memory);
        $memory->update(['pinned' => ! $memory->pinned]);

        return ['pinned' => $memory->pinned];
    }

    /** Deleting takes the earlier versions too, so removed information does not stay behind. */
    public function destroy(int $memory)
    {
        DB::transaction(function () use ($memory) {
            $ids = [Memory::findOrFail($memory)->id];
            while ($older = Memory::whereIn('superseded_by', $ids)->whereNotIn('id', $ids)->pluck('id')->all()) {
                $ids = [...$ids, ...$older];
            }
            // A waiting proposal built on a deleted memory would bring its text back.
            Memories::pending()->where(fn ($q) => $q->whereIn('replaces_id', $ids)->orWhereIn('merges_id', $ids))->delete();
            Memory::whereIn('id', $ids)->delete();
            Audit::log('memory.deleted', ['memories' => $ids]);
        });

        return ['ok' => true];
    }

    public function upload(Request $request)
    {
        $request->validate(['file' => ['required', 'file', 'max:200', 'extensions:txt,md']]);
        $name = mb_substr($request->file('file')->getClientOriginalName(), 0, 200);
        $text = $request->file('file')->get();
        abort_unless(mb_check_encoding($text, 'UTF-8'), 422, 'The file must be UTF-8 text.');

        DB::transaction(function () use ($name, $text) {
            Document::where('name', $name)->delete();
            foreach (mb_str_split($text, 1200) as $part => $content) {
                Document::create(['workspace_id' => Tenant::id(), 'name' => $name, 'part' => $part, 'content' => $content]);
            }
            Audit::log('document.saved', ['name' => $name]);
        });

        return response()->json(['name' => $name], 201);
    }

    public function removeDocument(Request $request)
    {
        $name = $request->validate(['name' => ['required', 'string']])['name'];
        Document::where('name', $name)->delete();
        Audit::log('document.deleted', ['name' => $name]);

        return ['ok' => true];
    }

    private function input(Request $request, ?Memory $old = null): array
    {
        $data = $request->validate([
            'content' => ['required', 'string', 'max:500'],
            'kind' => ['nullable', Rule::in(Memories::KINDS)],
            'department' => ['nullable', Rule::in(Memories::DEPARTMENTS)],
        ]);

        return [
            'content' => $data['content'],
            'kind' => $data['kind'] ?? $old?->kind ?? 'fact',
            'importance' => $old?->importance ?? 3,
            'department' => $old ? $old->department : ($data['department'] ?? null),
        ];
    }
}
