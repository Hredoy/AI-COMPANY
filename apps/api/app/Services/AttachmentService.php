<?php

namespace App\Services;

use App\Models\Attachment;
use App\Models\Meeting;
use App\Models\Task;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

/** A refused upload, with a stable code and the HTTP status to report. */
class AttachmentProblem extends RuntimeException
{
    public function __construct(public readonly string $errorCode, string $message, public readonly int $httpStatus = 422)
    {
        parent::__construct($message);
    }
}

/**
 * Stores files for tasks and meetings. A file is accepted only if its extension is on the allow-list AND its content
 * really is that kind of file; it is stored under a random name on the private disk and never served inline.
 */
class AttachmentService
{
    /** Display name only: no path parts, no control characters, at most 120 characters. */
    public static function sanitizeName(string $name): string
    {
        $name = basename(str_replace('\\', '/', $name));
        // Control characters, C1 controls, zero-width and bidirectional-override characters (they can make a name look like another one).
        $clean = preg_replace('/[\x00-\x1f\x7f\x{0080}-\x{009F}\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}\x{FEFF}]+/u', '', $name);
        $name = trim($clean ?? preg_replace('/[^\x20-\x7e]/', '', $name) ?? '');
        if ($name === '' || $name === '.' || $name === '..') {
            return 'file';
        }
        if (mb_strlen($name) <= 120) {
            return $name;
        }
        // Shorten the stem, never the extension: the extension decides whether the file is allowed at all.
        $ext = pathinfo($name, PATHINFO_EXTENSION);
        $ext = $ext !== '' && strlen($ext) <= 10 ? '.'.$ext : '';

        return mb_substr($name, 0, 120 - strlen($ext)).$ext;
    }

    public function add(Model $target, UploadedFile $file, User $by): Attachment
    {
        $type = $target instanceof Task ? 'task' : 'meeting';
        $closed = $target instanceof Task ? config('attachments.closed_task_statuses') : config('attachments.closed_meeting_statuses');
        if (in_array($target->status, $closed, true)) {
            throw new AttachmentProblem('closed', "This {$type} is {$target->status}; nothing can be attached any more.", 409);
        }
        if (! $file->isValid()) {
            throw new AttachmentProblem('upload_failed', 'The upload did not complete. Try again.');
        }

        $name = self::sanitizeName((string) $file->getClientOriginalName());
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $kind = config('attachments.types')[$ext] ?? null;
        if ($kind === null) {
            throw new AttachmentProblem('type_not_allowed', 'That file type is not allowed. Use text, Markdown, JSON, CSV, a log, an image (png, jpg, gif, webp) or a PDF.');
        }
        $max = (int) config('attachments.max_bytes');
        if ((int) $file->getSize() > $max) {
            throw new AttachmentProblem('too_large', 'That file is larger than '.round($max / 1048576).' MB.');
        }
        if (Attachment::where('attachable_type', $type)->where('attachable_id', $target->id)->count() >= (int) config('attachments.max_per_target')) {
            throw new AttachmentProblem('too_many', 'At most '.config('attachments.max_per_target').' files can be attached.');
        }

        $content = (string) file_get_contents($file->getRealPath());
        $mime = $this->verify($kind, $ext, $content);

        $stored = Str::uuid().'.'.$ext;
        Storage::disk('local')->put("attachments/{$type}/{$target->id}/{$stored}", $content);

        try {
            $a = Attachment::create([
                'attachable_type' => $type, 'attachable_id' => $target->id, 'project_id' => $target->project_id,
                'original_name' => $name, 'stored_name' => $stored, 'kind' => $kind, 'mime' => $mime,
                'bytes' => strlen($content), 'sha256' => hash('sha256', $content), 'uploaded_by' => $by->id,
            ]);
        } catch (\Throwable $e) {
            Storage::disk('local')->delete("attachments/{$type}/{$target->id}/{$stored}"); // never leave an orphan file behind
            throw $e;
        }
        Audit::record('attachment.add', $a, 'allowed', ['name' => $name, 'bytes' => strlen($content), 'target' => "{$type}:{$target->id}"], $by->id);

        return $a;
    }

    public function remove(Attachment $a, User $by): void
    {
        Storage::disk('local')->delete($a->path());
        Audit::record('attachment.remove', $a, 'allowed', ['name' => $a->original_name, 'bytes' => (int) $a->bytes, 'target' => "{$a->attachable_type}:{$a->attachable_id}"], $by->id);
        $a->delete();
    }

    /** Returns the real mime type, or throws content_mismatch. */
    private function verify(string $kind, string $ext, string $content): string
    {
        $bad = fn (string $why) => new AttachmentProblem('content_mismatch', "That file does not look like a real .{$ext} file ({$why}).");
        if ($kind === 'text') {
            if (str_contains($content, "\0")) {
                throw $bad('it contains binary data');
            }
            if (! mb_check_encoding($content, 'UTF-8')) {
                throw $bad('it is not UTF-8 text');
            }

            return 'text/plain';
        }
        if ($kind === 'pdf') {
            if (! str_starts_with($content, '%PDF-')) {
                throw $bad('it has no PDF header');
            }

            return 'application/pdf';
        }
        $expected = config('attachments.image_mimes')[$ext] ?? null;
        $info = @getimagesizefromstring($content);
        if ($info === false || ($info['mime'] ?? null) !== $expected) {
            throw $bad('its content is not that image type');
        }

        return $expected;
    }
}
