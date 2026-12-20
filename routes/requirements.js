const express = require("express");
const router = express.Router();
const db = require("../config/db");

// GET: Retrieve requirements for an event
router.get("/:eventId", async (req, res) => {
    try {
        const eventId = Number(req.params.eventId);

        if (!Number.isInteger(eventId) || eventId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid event ID."
            });
        }

        const [rows] = await db.query(`
            SELECT
                er.requirement_id,
                er.event_id,
                er.equipment_id,
                er.required_quantity,
                er.priority,
                e.equipment_name,
                e.category,
                e.total_quantity,
                e.available_quantity,
                e.rental_cost
            FROM event_requirements er
            JOIN equipment e
                ON er.equipment_id = e.equipment_id
            WHERE er.event_id = ?
            ORDER BY er.priority DESC, e.equipment_name ASC
        `, [eventId]);

        res.json({
            success: true,
            count: rows.length,
            requirements: rows
        });

    } catch (error) {
        console.error("Requirements retrieval error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve event requirements."
        });
    }
});

// POST: Add equipment requirement to an event
router.post("/", async (req, res) => {
    try {
        const {
            event_id,
            equipment_id,
            required_quantity,
            priority
        } = req.body;

        const eventId = Number(event_id);
        const equipmentId = Number(equipment_id);
        const quantity = Number(required_quantity);
        const requirementPriority = Number(priority ?? 1);

        if (
            !Number.isInteger(eventId) || eventId <= 0 ||
            !Number.isInteger(equipmentId) || equipmentId <= 0 ||
            !Number.isInteger(quantity) || quantity <= 0 ||
            !Number.isInteger(requirementPriority) ||
            requirementPriority < 1 || requirementPriority > 5
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter valid event, equipment, quantity and priority."
            });
        }

        const [events] = await db.query(
            "SELECT event_id FROM events WHERE event_id = ?",
            [eventId]
        );

        if (events.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const [equipment] = await db.query(
            `SELECT equipment_id, total_quantity
             FROM equipment
             WHERE equipment_id = ?`,
            [equipmentId]
        );

        if (equipment.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Equipment not found."
            });
        }

        if (quantity > equipment[0].total_quantity) {
            return res.status(400).json({
                success: false,
                message: "Required quantity exceeds total equipment quantity."
            });
        }

        const [result] = await db.query(`
            INSERT INTO event_requirements
                (event_id, equipment_id, required_quantity, priority)
            VALUES (?, ?, ?, ?)
        `, [
            eventId,
            equipmentId,
            quantity,
            requirementPriority
        ]);

        res.status(201).json({
            success: true,
            message: "Equipment requirement added successfully.",
            requirement_id: result.insertId
        });

    } catch (error) {
        console.error("Requirement creation error:", error);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "This equipment is already added to the event."
            });
        }

        res.status(500).json({
            success: false,
            message: "Unable to add equipment requirement."
        });
    }
});

module.exports = router;