<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('findings', function (Blueprint $t) {
            $t->uuid('fixed_by')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('findings', function (Blueprint $t) {
            $t->dropColumn('fixed_by');
        });
    }
};
