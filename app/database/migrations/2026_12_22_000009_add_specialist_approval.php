<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Built-in roles come from code. Roles the model wrote stay unused until Emon approves them.
        Schema::table('specialists', fn (Blueprint $t) => $t->timestamp('approved_at')->nullable());
    }
};
