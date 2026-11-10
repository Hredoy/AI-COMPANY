<?php

namespace App\Http\Controllers;

use App\Models\Attachment;
use App\Models\Meeting;
use App\Models\Task;
use App\Services\AttachmentProblem;
use App\Services\AttachmentService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Files for tasks and meetings. Adding and removing need ceo/admin/manager (see routes); every download is forced, never inline. */
class AttachmentController extends Controller
{
    public function __construct(private AttachmentService $attachments)
    {
    }

    private function err(string $code, string $msg, int $status): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $msg]], $status);
    }

    private function list(string $type, string $id): JsonResponse
    {
        $rows = Attachment::where('attachable_type', $type)->where('attachable_id', $id)->orderBy('created_at')->orderBy('id')->get();

        return response()->json(['data' => $rows->map->toApi()->values()]);
    }

    private function add(Request $request, $target): JsonResponse
    {
        $file = $request->file('file');
        if (! $file) {
            return $this->err('no_file', 'Choose a file to attach.', 422);
        }
        try {
            $a = $this->attachments->add($target, $file, $request->user());
        } catch (AttachmentProblem $e) {
            return $this->err($e->errorCode, $e->getMessage(), $e->httpStatus);
        }

        return response()->json(['data' => $a->toApi()], 201);
    }

    public function indexTask(Task $task): JsonResponse
    {
        return $this->list('task', $task->id);
    }

    public function indexMeeting(Meeting $meeting): JsonResponse
    {
        return $this->list('meeting', $meeting->id);
    }

    public function storeTask(Request $request, Task $task): JsonResponse
    {
        return $this->add($request, $task);
    }

    public function storeMeeting(Request $request, Meeting $meeting): JsonResponse
    {
        return $this->add($request, $meeting);
    }

    public function destroy(Request $request, Attachment $attachment): \Illuminate\Http\Response
    {
        $this->attachments->remove($attachment, $request->user());

        return response()->noContent();
    }

    public function download(Attachment $attachment): StreamedResponse|JsonResponse
    {
        $disk = Storage::disk('local');
        if (! $disk->exists($attachment->path())) {
            return $this->err('file_missing', 'The file is no longer in storage.', 404);
        }

        return $disk->download($attachment->path(), $attachment->original_name, [
            'Content-Type' => 'application/octet-stream',
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => 'sandbox',
        ]);
    }
}
