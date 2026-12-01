PROGRAM split_tail_block_scope
	// A block after the SPLIT fan keeps its own SCOPE rows, just like blocks in side paths.
	// Each SR latch is set by the rung wire (S1); its reset (R) is fed through a SCOPE.
	VAR
	    motor : bool;
	    reset_pb : bool;
	    run_lamp : bool;
	    horn : bool;
	    motor_ok : bool;
	    run_latch : sr;
	    horn_latch : sr;
	    ok_latch : sr;
	END_VAR;

	RUNG motor_indication
	    XIC motor;
	    SPLIT
	        SR run_latch();
	        SCOPE run_latch R
	            XIC reset_pb;
	        END_SCOPE;
	        OTE run_lamp;
	    END_SPLIT;
	    SPLIT
	        SR horn_latch();
	        SCOPE horn_latch R
	            XIC reset_pb;
	        END_SCOPE;
	        OTE horn;
	    END_SPLIT;
	    SR ok_latch();
	    SCOPE ok_latch R
	        XIC reset_pb;
	    END_SCOPE;
	    OTE motor_ok;
	END_RUNG;
END_PROGRAM;
