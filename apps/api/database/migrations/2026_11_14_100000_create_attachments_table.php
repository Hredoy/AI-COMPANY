<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('attachments', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('attachable_type', 10);
            $t->uuid('attachable_id');
            $t->foreignUuid('project_id')->constrained('projects');
            $t->string('original_name', 120);
            $t->string('stored_name', 80);
            $t->string('kind', 8);
            $t->string('mime', 60);
            $t->unsignedBigInteger('bytes');
            $t->char('sha256', 64);
            $t->uuid('uploaded_by')->nullable();
            $t->timestamps();
            $t->index(['attachable_type', 'attachable_id']);
        });
        DB::statement("ALTER TABLE attachments ADD CONSTRAINT attachments_type_check CHECK (attachable_type IN ('task','meeting'))");
        DB::statement("ALTER TABLE attachments ADD CONSTRAINT attachments_kind_check CHECK (kind IN ('text','image','pdf'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('attachments');
    }
};
