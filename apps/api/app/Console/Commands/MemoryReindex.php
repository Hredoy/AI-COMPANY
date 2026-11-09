<?php

namespace App\Console\Commands;

use App\Services\Memory\MemoryIndexer;
use Illuminate\Console\Command;

class MemoryReindex extends Command
{
    protected $signature = 'memory:reindex';

    protected $description = 'Re-index the markdown vault into the memory index';

    public function handle(MemoryIndexer $indexer): int
    {
        $result = $indexer->syncAll();
        $this->line(json_encode($result, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }
}
