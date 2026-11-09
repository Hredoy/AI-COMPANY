<?php

namespace App\Services\Memory;

use App\Models\Employee;
use App\Models\MemoryRecord;
use App\Models\Project;
use App\Services\ProjectAccess;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;

/**
 * The only way employees reach memory. Visibility is decided in the SQL WHERE clause (never by
 * post-filtering a ranked list); ranking only orders what is already visible.
 */
class MemoryRetriever
{
    private const MAX_TERMS = 50;

    private const MAX_CHARS = 2000;

    public function __construct(private readonly MemoryIndexer $indexer) {}

    /**
     * Any failure returns an empty collection (never a wider result). A swallowed Postgres error would leave a
     * surrounding transaction aborted, so a caller inside a transaction must guard with a savepoint (MemoryPrompt
     * does) and pass $sync = false: a vault sync (file reads plus many writes) must not run inside a long
     * transaction. With $sync = false the current index is read as is; the next call outside a transaction syncs.
     *
     * @return Collection<int, MemoryRecord>
     */
    public function retrieve(Employee $employee, ?Project $project, string $query, ?int $limit = null, bool $sync = true): Collection
    {
        $tsQuery = $this->buildQuery($query);
        if ($tsQuery === null) {
            return new Collection;
        }
        $limit = max(1, min($limit ?? (int) config('memory.retrieval_limit', 5), 50));

        try {
            if ($sync) {
                $this->indexer->syncIfStale();
            }

            $projectOk = $project !== null && ProjectAccess::check($employee, $project);
            $projectId = $projectOk ? $project->id : null;

            return MemoryRecord::query()
                ->where('broken', false)
                ->where(function (Builder $v) use ($employee, $projectId) {
                    $v->where(fn (Builder $q) => $q->where('scope', 'org')->where('status', 'approved'))
                        ->orWhere(fn (Builder $q) => $q->where('scope', 'employee')->where('employee_id', $employee->id)
                            ->whereIn('status', ['approved', 'unreviewed']));
                    if ($projectId !== null) {
                        $v->orWhere(fn (Builder $q) => $q->where('scope', 'project')->where('project_id', $projectId)
                            ->whereIn('status', ['approved', 'unreviewed']));
                    }
                })
                ->whereRaw("search @@ websearch_to_tsquery('simple', ?)", [$tsQuery])
                ->orderByRaw("ts_rank(search, websearch_to_tsquery('simple', ?)) desc", [$tsQuery])
                ->orderBy('created_at', 'desc')
                ->orderBy('id')
                ->limit($limit)
                ->get();
        } catch (\Throwable $e) {
            report($e);

            return new Collection;
        }
    }

    /** Reduces free text to bare words OR-ed together, so no operator syntax from the caller ever reaches Postgres. */
    public function buildQuery(string $text): ?string
    {
        if (! mb_check_encoding($text, 'UTF-8')) {
            $text = mb_convert_encoding($text, 'UTF-8', 'UTF-8');
        }
        $text = mb_substr($text, 0, self::MAX_CHARS);
        preg_match_all('/[\p{L}\p{M}\p{N}]+/u', mb_strtolower($text), $m);
        $terms = [];
        foreach ($m[0] as $w) {
            if (in_array($w, ['or', 'and', 'not'], true) || mb_strlen($w) > 64) {
                continue;
            }
            $terms[$w] = true;
            if (count($terms) >= self::MAX_TERMS) {
                break;
            }
        }

        return $terms === [] ? null : implode(' or ', array_keys($terms));
    }
}
