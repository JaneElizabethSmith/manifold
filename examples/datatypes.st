PROGRAM datatypes
	VAR_INPUT
		select_index : int;
	END_VAR;

	VAR
		cycle_time : time := T#250ms;
		label : string[40] := 'Pump $'A ready';
		status_text : wstring := "温度 $N 正常";
		thresholds : array[1..3] of real := [10.0, 12.5, 15.0];
		messages : array[0..1] of string := ['idle', 'running'];
		grid : array[0..1, 0..1] of int := [[1, 2], [3, 4]];
	END_VAR;

	LOOP update_display
		active_message := messages[select_index];
		threshold := thresholds[select_index];
		grid_value := grid[0, select_index];
	END_LOOP;
END_PROGRAM;
