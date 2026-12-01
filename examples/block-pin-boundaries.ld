PROGRAM block_pin_boundaries
	VAR
		first_block : ctud;
		middle_block : ctud;
		last_block : ctud;
	END_VAR;

	RUNG block_pin_boundaries
		CTUD first_block();
		SCOPE first_block CD
			XIC first_count_down;
		END_SCOPE;
		SCOPE first_block QD
			OTE first_down_done;
		END_SCOPE;
		CTUD middle_block();
		SCOPE middle_block CD
			XIC middle_count_down;
		END_SCOPE;
		SCOPE middle_block QD
			OTE middle_down_done;
		END_SCOPE;
		CTUD last_block();
		SCOPE last_block CD
			XIC last_count_down;
		END_SCOPE;
		SCOPE last_block QD
			OTE last_down_done;
		END_SCOPE;
	END_RUNG;
END_PROGRAM;
