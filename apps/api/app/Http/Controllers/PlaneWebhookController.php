<?php

namespace App\Http\Controllers;

use App\Models\Project;
use App\Services\Plane\PlaneSync;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PlaneWebhookController extends Controller
{
    public function __construct(private PlaneSync $sync)
    {
    }

    public function handle(Request $request): JsonResponse
    {
        $secret = (string) config('plane.webhook_secret');
        $given = strtolower((string) $request->header('X-Plane-Signature', ''));
        $raw = $request->getContent();
        // HMAC-SHA256 hex over the raw bytes, compared in constant time. An empty secret refuses everything.
        if ($secret === '' || $given === '' || ! hash_equals(hash_hmac('sha256', $raw, $secret), $given)) {
            return response()->json(['error' => ['code' => 'unauthenticated', 'message' => 'Bad signature.']], 401);
        }
        $body = json_decode($raw, true);
        if (! is_array($body)) {
            return response()->json(['error' => ['code' => 'bad_json', 'message' => 'Body is not JSON.']], 400);
        }

        $delivery = (string) ($body['delivery_id'] ?? $request->header('X-Plane-Delivery', ''));
        if ($delivery === '') {
            return response()->json(['error' => ['code' => 'bad_request', 'message' => 'Missing delivery id.']], 400);
        }
        $event = (string) ($body['event'] ?? $request->header('X-Plane-Event', ''));
        $data = is_array($body['data'] ?? null) ? $body['data'] : [];
        $planeProject = (string) ($data['project'] ?? '');

        $inserted = DB::table('plane_webhook_events')->insertOrIgnore([
            'delivery_id' => $delivery, 'event' => $event, 'entity_id' => (string) ($body['entity_id'] ?? ($data['id'] ?? '')),
            'plane_project' => $planeProject !== '' ? $planeProject : null, 'status' => 'received',
        ]);
        if (! $inserted) {
            return response()->json(['status' => 'duplicate']);
        }
        $mark = fn (string $status, ?string $error = null) => DB::table('plane_webhook_events')->where('delivery_id', $delivery)->update(['status' => $status, 'error' => $error ? mb_substr($error, 0, 300) : null]);

        if (($body['entity_type'] ?? '') !== 'issue' || ! str_starts_with($event, 'workitem.') || str_starts_with($event, 'workitem.comment')) {
            $mark('ignored');

            return response()->json(['status' => 'ignored']);
        }
        if (in_array($event, ['workitem.deleted', 'workitem.archived'], true)) {
            // Plane sends data = {} for deletes: find the work item by entity_id within the mapped projects only.
            $ids = Project::whereIn('key', array_values((array) config('plane.project_map')))->pluck('id')->all();
            try {
                $result = $this->sync->remove($event, (string) ($body['entity_id'] ?? ($data['id'] ?? '')), $ids);
            } catch (\Throwable $e) {
                $mark('failed', $e->getMessage());
                report($e);

                return response()->json(['error' => ['code' => 'sync_failed', 'message' => 'Could not apply the event.']], 500);
            }
            $mark($result);

            return response()->json(['status' => $result]);
        }
        $projectKey = (array) config('plane.project_map');
        $project = isset($projectKey[$planeProject]) ? Project::where('key', $projectKey[$planeProject])->first() : null;
        if (! $project) {
            $mark('unmapped');

            return response()->json(['status' => 'unmapped'], 202);
        }

        try {
            $result = $this->sync->apply($event, $data, $project);
        } catch (\Throwable $e) {
            $mark('failed', $e->getMessage());
            report($e);

            return response()->json(['error' => ['code' => 'sync_failed', 'message' => 'Could not apply the event.']], 500);
        }
        $mark($result);

        return response()->json(['status' => $result]);
    }
}
