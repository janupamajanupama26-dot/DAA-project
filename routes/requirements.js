const express = require("express");
const router = express.Router();
const db = require("../config/db");

function validId(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0;
}

function validateRequirement(body) {
    const eventId = Number(body.event_id);
    const equipmentId = Number(body.equipment_id);
    const quantity = Number(body.required_quantity);
    const priority = Number(body.priority ?? 1);

    if (!validId(eventId) || !validId(equipmentId)) {
        return { error: "Select a valid event and equipment." };
    }

    if (!Number.isInteger(quantity) || quantity <= 0) {
        return { error: "Required quantity must be a positive whole number." };
    }

    if (!Number.isInteger(priority) || priority < 1 || priority > 5) {
        return { error: "Priority must be between 1 and 5." };
    }

    return { eventId, equipmentId, quantity, priority };
}

async function activeAllocations(connection, eventId) {
    const [rows] = await connection.query(
        `SELECT allocation_id
         FROM allocations
         WHERE event_id = ?
           AND allocation_status = 'Allocated'
         LIMIT 1`,
        [eventId]
    );

    return rows.length > 0;
}

async function checkEquipment(connection, equipmentId, quantity) {
    const [rows] = await connection.query(
        `SELECT equipment_id, total_quantity
         FROM equipment
         WHERE equipment_id = ?
         FOR UPDATE`,
        [equipmentId]
    );

    if (!rows.length) {
        return { error: "Equipment not found." };
    }

    if (quantity > Number(rows[0].total_quantity)) {
        return {
            error: "Required quantity exceeds total equipment quantity."
        };
    }

    return { success: true };
}

// GET: Retrieve requirements for an event
router.get("/:eventId", async (req, res) => {
    const eventId = Number(req.params.eventId);

    if (!validId(eventId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    try {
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
                e.rental_cost,
                e.condition_status
            FROM event_requirements er
            JOIN equipment e
                ON er.equipment_id = e.equipment_id
            WHERE er.event_id = ?
            ORDER BY er.priority DESC, e.equipment_name ASC
        `, [eventId]);

        return res.json({
            success: true,
            count: rows.length,
            requirements: rows
        });
    } catch (error) {
        console.error("Requirements retrieval error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve event requirements.",
            error: error.message
        });
    }
});

// POST: Add a requirement
router.post("/", async (req, res) => {
    const data = validateRequirement(req.body || {});

    if (data.error) {
        return res.status(400).json({
            success: false,
            message: data.error
        });
    }

    let connection;
    let started = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        started = true;

        const [events] = await connection.query(
            "SELECT event_id FROM events WHERE event_id = ? FOR UPDATE",
            [data.eventId]
        );

        if (!events.length) {
            await connection.rollback();
            started = false;
            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        if (await activeAllocations(connection, data.eventId)) {
            await connection.rollback();
            started = false;
            return res.status(409).json({
                success: false,
                message: "Release active allocations before changing requirements."
            });
        }

        const equipmentCheck = await checkEquipment(
            connection,
            data.equipmentId,
            data.quantity
        );

        if (equipmentCheck.error) {
            await connection.rollback();
            started = false;
            return res.status(400).json({
                success: false,
                message: equipmentCheck.error
            });
        }

        const [result] = await connection.query(
            `INSERT INTO event_requirements
                (event_id, equipment_id, required_quantity, priority)
             VALUES (?, ?, ?, ?)`,
            [
                data.eventId,
                data.equipmentId,
                data.quantity,
                data.priority
            ]
        );

        await connection.commit();
        started = false;

        return res.status(201).json({
            success: true,
            message: "Equipment requirement added successfully.",
            requirement_id: result.insertId
        });
    } catch (error) {
        if (connection && started) await connection.rollback();

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "This equipment is already added to the event."
            });
        }

        console.error("Requirement creation error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to add equipment requirement.",
            error: error.message
        });
    } finally {
        if (connection) connection.release();
    }
});

// PUT: Edit a requirement
router.put("/:id", async (req, res) => {
    const requirementId = Number(req.params.id);

    if (!validId(requirementId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid requirement ID."
        });
    }

    const data = validateRequirement(req.body || {});

    if (data.error) {
        return res.status(400).json({
            success: false,
            message: data.error
        });
    }

    let connection;
    let started = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        started = true;

        const [existingRows] = await connection.query(
            `SELECT requirement_id, event_id
             FROM event_requirements
             WHERE requirement_id = ?
             FOR UPDATE`,
            [requirementId]
        );

        if (!existingRows.length) {
            await connection.rollback();
            started = false;
            return res.status(404).json({
                success: false,
                message: "Requirement not found."
            });
        }

        const oldEventId = Number(existingRows[0].event_id);
        const eventIds = [...new Set([oldEventId, data.eventId])]
            .sort((a, b) => a - b);

        for (const eventId of eventIds) {
            const [events] = await connection.query(
                "SELECT event_id FROM events WHERE event_id = ? FOR UPDATE",
                [eventId]
            );

            if (!events.length) {
                await connection.rollback();
                started = false;
                return res.status(404).json({
                    success: false,
                    message: "Selected event not found."
                });
            }
        }

        for (const eventId of eventIds) {
            if (await activeAllocations(connection, eventId)) {
                await connection.rollback();
                started = false;
                return res.status(409).json({
                    success: false,
                    message: "Release active allocations before editing requirements."
                });
            }
        }

        const equipmentCheck = await checkEquipment(
            connection,
            data.equipmentId,
            data.quantity
        );

        if (equipmentCheck.error) {
            await connection.rollback();
            started = false;
            return res.status(400).json({
                success: false,
                message: equipmentCheck.error
            });
        }

        await connection.query(
            `UPDATE event_requirements
             SET event_id = ?,
                 equipment_id = ?,
                 required_quantity = ?,
                 priority = ?
             WHERE requirement_id = ?`,
            [
                data.eventId,
                data.equipmentId,
                data.quantity,
                data.priority,
                requirementId
            ]
        );

        await connection.commit();
        started = false;

        return res.json({
            success: true,
            message: "Equipment requirement updated successfully."
        });
    } catch (error) {
        if (connection && started) await connection.rollback();

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "This equipment is already added to the event."
            });
        }

        console.error("Requirement update error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update equipment requirement.",
            error: error.message
        });
    } finally {
        if (connection) connection.release();
    }
});

// DELETE: Remove a requirement
router.delete("/:id", async (req, res) => {
    const requirementId = Number(req.params.id);

    if (!validId(requirementId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid requirement ID."
        });
    }

    let connection;
    let started = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        started = true;

        const [rows] = await connection.query(
            `SELECT requirement_id, event_id
             FROM event_requirements
             WHERE requirement_id = ?
             FOR UPDATE`,
            [requirementId]
        );

        if (!rows.length) {
            await connection.rollback();
            started = false;
            return res.status(404).json({
                success: false,
                message: "Requirement not found."
            });
        }

        const eventId = Number(rows[0].event_id);

        const [events] = await connection.query(
            "SELECT event_id FROM events WHERE event_id = ? FOR UPDATE",
            [eventId]
        );

        if (!events.length) {
            await connection.rollback();
            started = false;
            return res.status(404).json({
                success: false,
                message: "Associated event not found."
            });
        }

        if (await activeAllocations(connection, eventId)) {
            await connection.rollback();
            started = false;
            return res.status(409).json({
                success: false,
                message: "Release active allocations before deleting requirements."
            });
        }

        await connection.query(
            "DELETE FROM event_requirements WHERE requirement_id = ?",
            [requirementId]
        );

        await connection.commit();
        started = false;

        return res.json({
            success: true,
            message: "Equipment requirement deleted successfully."
        });
    } catch (error) {
        if (connection && started) await connection.rollback();

        console.error("Requirement deletion error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete equipment requirement.",
            error: error.message
        });
    } finally {
        if (connection) connection.release();
    }
});

module.exports = router;