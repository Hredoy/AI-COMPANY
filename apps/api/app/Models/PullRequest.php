<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PullRequest extends Model
{
    use HasUuids;

    protected $guarded = [];

    public function task(): BelongsTo
    {
        return $this->belongsTo(Task::class);
    }

    public function repository(): BelongsTo
    {
        return $this->belongsTo(ProjectRepository::class, 'repository_id');
    }

    public function toApi(): array
    {
        $pending = ApprovalRequest::where('type', 'pr_merge')->where('status', 'pending')->where('payload->pr_id', $this->id)->orderBy('created_at')->first();

        return [
            'pending_approval' => $pending ? ['id' => $pending->id, 'head_sha' => $pending->payload['head_sha'] ?? null, 'requested_at' => $pending->created_at] : null,
            'id' => $this->id, 'task_id' => $this->task_id, 'repository_id' => $this->repository_id,
            'branch' => $this->branch, 'base_branch' => $this->base_branch, 'number' => $this->number, 'url' => $this->url,
            'head_sha' => $this->head_sha, 'status' => $this->status, 'opened_by' => $this->opened_by, 'merged_by' => $this->merged_by,
            'merge_approval_id' => $this->merge_approval_id, 'merge_error' => $this->merge_error, 'source' => $this->source,
            'created_at' => $this->created_at, 'updated_at' => $this->updated_at,
        ];
    }
}
