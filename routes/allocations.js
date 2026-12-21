const express = require("express");
const router = express.Router();
const db = require("../config/db");
const path = require("path");
const { execFileSync } = require("child_process");

const ORGANIZER_ID = 1;

const executablePath = path.join(
    __dirname,
    "..",
    "algorithms",
    process.platform === "win32" ? "allocate.exe" : "allocate"
);

function timeToMinutes(time) {
    const parts = String(time).split(":");

    if (parts.length < 2) {
        throw new Error("Invalid event time.");
    }

    return Number(parts[0]) * 60 + Number(parts[1]);
}

function runAllocationAlgorithm(input) {
    return execFileSync(executablePath, [], {
        input,
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 1024 * 1024
    });
}

// GET: Retrieve saved allocation results for an event
router.get("/:eventId", async (req, res) => {
    const eventId = Number(req.params.eventId);

    if (!Number.isInteger(eventId) || eventId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    try {
        const [events] = await db.query(
            `SELECT
                event_id,
                event_name,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                TIME_FORMAT(start_time, '%H:%i') AS start_time,
                TIME_FORMAT(end_time, '%H:%i') AS end_time,
                budget,
                status
             FROM events
             WHERE event_id = ? AND organizer_id = ?`,
            [eventId, ORGANIZER_ID]
        );

        if (events.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const [requirements] = await db.query(
            `SELECT
                r.requirement_id,
                r.equipment_id,
                r.required_quantity,
                r.priority,
                e.equipment_name,
                e.category,
                e.rental_cost,
                e.condition_status,
                a.allocation_id,
                a.allocated_quantity,
                a.allocation_status,
                a.allocated_at
             FROM event_requirements r
             INNER JOIN equipment e
                ON r.equipment_id = e.equipment_id
             LEFT JOIN allocations a
                ON a.event_id = r.event_id
               AND a.equipment_id = r.equipment_id
               AND a.allocation_status = 'Allocated'
             WHERE r.event_id = ?
             ORDER BY r.requirement_id`,
            [eventId]
        );

        const allocations = requirements.map(item => ({
            ...item,
            required_quantity: Number(item.required_quantity),
            rental_cost: Number(item.rental_cost),
            allocated_quantity: Number(item.allocated_quantity || 0),
            cost: Number(item.allocated_quantity || 0) *
                  Math.round(Number(item.rental_cost))
        }));

        const totalCost = allocations.reduce(
            (sum, item) => sum + item.cost,
            0
        );

        const allocatedItems = allocations.filter(
            item => item.allocated_quantity > 0
        );

        res.json({
            success: true,
            event: events[0],
            summary: {
                budget: Number(events[0].budget),
                total_cost: totalCost,
                remaining_budget: Number(events[0].budget) - totalCost,
                allocated_types: allocatedItems.length,
                allocated_units: allocatedItems.reduce(
                    (sum, item) => sum + item.allocated_quantity,
                    0
                ),
                unallocated_types: allocations.length - allocatedItems.length
            },
            allocations,
            has_active_allocations: allocatedItems.length > 0
        });

    } catch (error) {
        console.error("Get allocation error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve allocation results."
        });
    }
});

// DELETE: Release all active allocations for an event
router.delete("/:eventId", async (req, res) => {
    const eventId = Number(req.params.eventId);

    if (!Number.isInteger(eventId) || eventId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [events] = await connection.query(
            `SELECT
                event_id,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                TIME_FORMAT(start_time, '%H:%i:%s') AS start_time,
                TIME_FORMAT(end_time, '%H:%i:%s') AS end_time
             FROM events
             WHERE event_id = ? AND organizer_id = ?
             FOR UPDATE`,
            [eventId, ORGANIZER_ID]
        );

        if (events.length === 0) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const event = events[0];

        const [activeAllocations] = await connection.query(
            `SELECT allocation_id, equipment_id
             FROM allocations
             WHERE event_id = ?
               AND allocation_status = 'Allocated'
             FOR UPDATE`,
            [eventId]
        );

        if (activeAllocations.length === 0) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "There are no active allocations to release."
            });
        }

        const equipmentIds = activeAllocations.map(
            item => item.equipment_id
        );

        const placeholders = equipmentIds.map(() => "?").join(",");

        await connection.query(
            `UPDATE allocations
             SET allocation_status = 'Released'
             WHERE event_id = ?
               AND allocation_status = 'Allocated'`,
            [eventId]
        );

        const [bookingResult] = await connection.query(
            `UPDATE bookings
             SET booking_status = 'Cancelled'
             WHERE event_id = ?
               AND booking_date = ?
               AND start_time = ?
               AND end_time = ?
               AND booking_status = 'Confirmed'
               AND equipment_id IN (${placeholders})`,
            [
                eventId,
                event.event_date,
                event.start_time,
                event.end_time,
                ...equipmentIds
            ]
        );

        await connection.commit();

        res.json({
            success: true,
            message: "Event allocations released successfully.",
            released_allocations: activeAllocations.length,
            cancelled_bookings: bookingResult.affectedRows
        });

    } catch (error) {
        if (connection) {
            await connection.rollback().catch(() => {});
        }

        console.error("Release allocation error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to release allocations.",
            error: error.message
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});

// POST: Run smart allocation for an event
router.post("/:eventId", async (req, res) => {
    const eventId = Number(req.params.eventId);

    if (!Number.isInteger(eventId) || eventId <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [eventRows] = await connection.query(
            `SELECT
                event_id,
                organizer_id,
                event_name,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                TIME_FORMAT(start_time, '%H:%i:%s') AS start_time,
                TIME_FORMAT(end_time, '%H:%i:%s') AS end_time,
                budget
             FROM events
             WHERE event_id = ? AND organizer_id = ?
             FOR UPDATE`,
            [eventId, ORGANIZER_ID]
        );

        if (eventRows.length === 0) {
            await connection.rollback();

            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const event = eventRows[0];

        const [requirements] = await connection.query(
            `SELECT
                r.equipment_id,
                r.required_quantity,
                r.priority,
                e.equipment_name,
                e.total_quantity,
                e.rental_cost,
                e.condition_status
             FROM event_requirements r
             INNER JOIN equipment e
                ON r.equipment_id = e.equipment_id
             WHERE r.event_id = ?
             ORDER BY r.equipment_id`,
            [eventId]
        );

        if (requirements.length === 0) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Add equipment requirements before running allocation."
            });
        }

        const [existingAllocations] = await connection.query(
            `SELECT allocation_id
             FROM allocations
             WHERE event_id = ?
               AND allocation_status = 'Allocated'
             LIMIT 1
             FOR UPDATE`,
            [eventId]
        );

        if (existingAllocations.length > 0) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: "This event already has allocations. Release them before running allocation again."
            });
        }

        const equipmentIds = requirements.map(
            item => item.equipment_id
        );

        const placeholders = equipmentIds.map(() => "?").join(",");

        await connection.query(
            `SELECT equipment_id
             FROM equipment
             WHERE equipment_id IN (${placeholders})
             ORDER BY equipment_id
             FOR UPDATE`,
            equipmentIds
        );

        const [bookings] = await connection.query(
            `SELECT
                equipment_id,
                TIME_FORMAT(start_time, '%H:%i:%s') AS start_time,
                TIME_FORMAT(end_time, '%H:%i:%s') AS end_time,
                quantity
             FROM bookings
             WHERE booking_date = ?
               AND booking_status IN ('Pending', 'Confirmed')
               AND equipment_id IN (${placeholders})`,
            [event.event_date, ...equipmentIds]
        );

        const budget = Math.floor(Number(event.budget));
        const eventStart = timeToMinutes(event.start_time);
        const eventEnd = timeToMinutes(event.end_time);

        const inputLines = [
            `${budget} ${requirements.length}`,
            `${eventStart} ${eventEnd}`
        ];

        for (const item of requirements) {
            const itemBookings = bookings.filter(
                booking => booking.equipment_id === item.equipment_id
            );

            const usableQuantity =
                item.condition_status === "Damaged"
                    ? 0
                    : Number(item.total_quantity);

            const unitCost = Math.round(Number(item.rental_cost));

            inputLines.push(
                [
                    item.equipment_id,
                    item.required_quantity,
                    unitCost,
                    item.priority,
                    usableQuantity,
                    itemBookings.length
                ].join(" ")
            );

            for (const booking of itemBookings) {
                inputLines.push(
                    [
                        timeToMinutes(booking.start_time),
                        timeToMinutes(booking.end_time),
                        booking.quantity
                    ].join(" ")
                );
            }
        }

        const algorithmInput = inputLines.join("\n") + "\n";
        const output = runAllocationAlgorithm(algorithmInput);

        const outputLines = output
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);

        if (outputLines[0] !== "EVENTKIT_RESULT") {
            throw new Error("Unexpected output from allocation algorithm.");
        }

        const resultLines = outputLines.slice(1);

        const summaryLine = resultLines.find(
            line => line.startsWith("SUMMARY ")
        );

        if (!summaryLine) {
            throw new Error("Allocation summary was not returned.");
        }

        const allocationResults = resultLines
            .filter(line => !line.startsWith("SUMMARY "))
            .map(line => {
                const values = line.split(/\s+/).map(Number);

                if (
                    values.length !== 5 ||
                    values.some(value => !Number.isFinite(value))
                ) {
                    throw new Error("Invalid allocation result returned by C++.");
                }

                return {
                    equipment_id: values[0],
                    allocated_quantity: values[1],
                    cost: values[2],
                    available_quantity: values[3],
                    knapsack_selected: values[4] === 1
                };
            });

        const summaryValues = summaryLine
            .split(/\s+/)
            .slice(1)
            .map(Number);

        if (
            summaryValues.length !== 3 ||
            summaryValues.some(value => !Number.isFinite(value))
        ) {
            throw new Error("Invalid allocation summary.");
        }

        const [totalCost, allocatedTypes, allocatedUnits] = summaryValues;

        const savedAllocations = [];

        for (const result of allocationResults) {
            if (
                !Number.isInteger(result.equipment_id) ||
                !Number.isInteger(result.allocated_quantity) ||
                result.allocated_quantity < 0
            ) {
                throw new Error("Invalid equipment allocation quantity.");
            }

            const requirement = requirements.find(
                item => item.equipment_id === result.equipment_id
            );

            if (!requirement) {
                throw new Error("Algorithm returned an unknown equipment ID.");
            }

            if (
                result.allocated_quantity >
                Number(requirement.required_quantity)
            ) {
                throw new Error("Algorithm allocated more than the required quantity.");
            }

            if (result.allocated_quantity === 0) {
                continue;
            }

            if (
                result.allocated_quantity > result.available_quantity ||
                result.available_quantity > Number(requirement.total_quantity)
            ) {
                throw new Error("Algorithm returned an invalid availability value.");
            }

            const [bookingResult] = await connection.query(
                `INSERT INTO bookings
                (
                    event_id,
                    equipment_id,
                    booking_date,
                    start_time,
                    end_time,
                    quantity,
                    booking_status
                )
                VALUES (?, ?, ?, ?, ?, ?, 'Confirmed')`,
                [
                    eventId,
                    result.equipment_id,
                    event.event_date,
                    event.start_time,
                    event.end_time,
                    result.allocated_quantity
                ]
            );

            const [allocationResult] = await connection.query(
                `INSERT INTO allocations
                (
                    event_id,
                    equipment_id,
                    allocated_quantity,
                    allocation_status
                )
                VALUES (?, ?, ?, 'Allocated')`,
                [
                    eventId,
                    result.equipment_id,
                    result.allocated_quantity
                ]
            );

            savedAllocations.push({
                allocation_id: allocationResult.insertId,
                booking_id: bookingResult.insertId,
                equipment_id: result.equipment_id,
                equipment_name: requirement.equipment_name,
                required_quantity: Number(requirement.required_quantity),
                allocated_quantity: result.allocated_quantity,
                unit_cost: Number(requirement.rental_cost),
                cost: result.cost,
                available_quantity: result.available_quantity,
                knapsack_selected: result.knapsack_selected
            });
        }

        await connection.commit();

        res.json({
            success: true,
            message: "Smart allocation completed successfully.",
            event: {
                event_id: event.event_id,
                event_name: event.event_name,
                event_date: event.event_date
            },
            summary: {
                budget,
                total_cost: totalCost,
                remaining_budget: budget - totalCost,
                allocated_types: allocatedTypes,
                allocated_units: allocatedUnits,
                unallocated_types: requirements.length - savedAllocations.length
            },
            allocations: savedAllocations,
            algorithm_output: output
        });

    } catch (error) {
        if (connection) {
            await connection.rollback().catch(() => {});
        }

        console.error("Smart allocation error:", error);

        res.status(500).json({
            success: false,
            message: "Smart allocation failed.",
            error: error.message
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});

module.exports = router;