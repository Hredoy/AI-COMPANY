<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('playbooks', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->string('name', 100);
            $t->text('description')->nullable();
            $t->jsonb('steps');
            $t->uuid('created_by')->nullable();
            $t->timestamps();
        });
        DB::statement('CREATE UNIQUE INDEX playbooks_name_unique ON playbooks (lower(name))');
    }

    public function down(): void
    {
        Schema::dropIfExists('playbooks');
    }
};
