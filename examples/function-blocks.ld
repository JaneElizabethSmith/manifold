PROGRAM function_blocks
	VAR_INPUT
		start_pb : bool;
		pulse : bool;
		clear : bool;
		set_pb : bool;
		reset_pb : bool;
	END_VAR;

	VAR_OUTPUT
		lamp : bool;
		full : bool;
		latched : bool;
	END_VAR;

	VAR
		t_on : ton := T#2s;
		t_off : tof := T#2s;
		t_pulse : tp := T#500ms;
		t_ret : tonr := T#10s;
		t_offr : tofr := T#3s;
		t_rto : rto := T#5s;
		t_rtor : rtor := T#5s;
		c_up : ctu;
		c_down : ctd;
		c_both : ctud;
		rt : r_trig;
		ft : f_trig;
		latch_sr : sr;
		latch_rs : rs;
	END_VAR;

	RUNG on_delay_family
		XIC start_pb;
		TON t_on(PT := T#2s);
		TOF t_off(PT := T#2s);
		TP t_pulse(PT := T#500ms);
		OTE lamp;
	END_RUNG;

	RUNG retentive_timers
		XIC start_pb;
		TONR t_ret(PT := T#10s);
		TOFR t_offr(PT := T#3s);
		RTO t_rto(PT := T#5s);
		RTOR t_rtor(PT := T#5s);
	END_RUNG;

	RUNG counters
		XIC pulse;
		CTU c_up(PV := 10);
		CTD c_down(PV := 10);
		CTUD c_both(CD := clear, PV := 10);
		OTE full;
	END_RUNG;

	RUNG triggers
		XIC start_pb;
		R_TRIG rt();
		F_TRIG ft();
	END_RUNG;

	RUNG bistables
		XIC set_pb;
		SR latch_sr(R := reset_pb);
		RS latch_rs(R1 := reset_pb);
		OTE latched;
	END_RUNG;
END_PROGRAM;
