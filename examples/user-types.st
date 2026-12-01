PROGRAM user_types
	TYPE motor_state_t : (
		stopped,
		starting,
		running,
		faulted
	);
	END_TYPE;

	TYPE sensor_t : STRUCT
		value : real;
		label : string[40];
	END_STRUCT;
	END_TYPE;

	TYPE plant_t : STRUCT
		sensors : array[0..1] of sensor_t;
	END_STRUCT;
	END_TYPE;

	FUNCTION_BLOCK drive_fb
		VAR_INPUT
			enable : bool;
			target : real;
		END_VAR;
		VAR_OUTPUT
			feedback : real;
		END_VAR;
	END_FUNCTION_BLOCK;

	VAR
		state : motor_state_t := motor_state_t#stopped;
		plant : plant_t;
		drive : drive_fb;
	END_VAR;

	LOOP update_plant
		drive.enable := TRUE;
		drive.target := plant.sensors[0].value;
		plant.sensors[1].value := drive.feedback;
		state := motor_state_t#running;
	END_LOOP;
END_PROGRAM;
