/* Our abilities' and moves' code and tables: main RAM [0x023CC000, 0x023D2000), 24 KiB below the nuzlocke region
   (0x023D2000) and the advanced trainer AI (0x023D4000). The build lowers the main arena end to 0x023CC000. */
MEMORY { sg (rwx) : ORIGIN = 0x023CC000, LENGTH = 0x6000 }
SECTIONS
{
    .text : { *(.text*) *(.rodata*) } > sg
    .data : { *(.data*) } > sg
    .bss : { *(.bss*) *(COMMON) } > sg
    /DISCARD/ : { *(.ARM.exidx*) *(.ARM.attributes) *(.comment) }
}
