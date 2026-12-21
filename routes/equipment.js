const express = require("express");
const router = express.Router();
const db = require("../config/db");

const VALID_CONDITIONS = ["Good", "Fair", "Damaged"];

function validId(value) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0;
}

function validateEquipment(data) {
    const equipmentName = String(data.equipment_name || "").trim();
    const category = String(data.category || "").trim() || null;
    const totalQuantity = Number(data.total_quantity);
    const rentalCost = Number(data.rental_cost);
    const conditionStatus = data.condition_status || "Good";

    if (!equipmentName || equipmentName.length > 100) {
        return { error: "Equipment name is required and must not exceed 100 characters." };
    }

    if (!Number.isInteger(totalQuantity) || totalQuantity <= 0) {
        return { error: "Total quantity must be a positive whole number." };
    }

    if (!Number.isFinite(rentalCost) || rentalCost < 0) {
        return { error: "Rental cost must be a valid non-negative number." };
    }

    if (!VALID_CONDITIONS.includes(conditionStatus)) {
        return { error: "Condition must be Good, Fair or Damaged." };
    }

    return {
        equipmentName,
        category,
        totalQuantity,
        rentalCost,
        conditionStatus
    };
}

async function countReferences(connection, equipmentId) {
    const tables = ["event_requirements", "allocations", "bookings"];
    let total = 0;

    for (const table of tables) {
        const [rows] = await connection.query(
            `SELECT COUNT(*) AS total FROM ${table} WHERE equipment_id = ?`,
            [equipmentId]
        );

        total += Number(rows[0].total);
    }

    return total;
}

// GET: Retrieve all equipment
router.get("/", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                equipment_id,
                equipment_name,
                category,
                total_quantity,
                available_quantity,
                rental_cost,
                condition_status
            FROM equipment
            ORDER BY equipment_id DESC
        `);

        return res.json({
            success: true,
            count: rows.length,
            equipment: rows
        });
    } catch (error) {
        console.error("Equipment retrieval error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve equipment.",
            error: error.message || error.code || String(error)
        });
    }
});

// POST: Add equipment
router.post("/", async (req, res) => {
    const equipment = validateEquipment(req.body || {});

    if (equipment.error) {
        return res.status(400).json({
            success: false,
            message: equipment.error
        });
    }

    try {
        const [result] = await db.query(
            `INSERT INTO equipment
                (equipment_name, category, total_quantity,
                 available_quantity, rental_cost, condition_status)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                equipment.equipmentName,
                equipment.category,
                equipment.totalQuantity,
                equipment.totalQuantity,
                equipment.rentalCost,
                equipment.conditionStatus
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Equipment added successfully.",
            equipment_id: result.insertId
        });
    } catch (error) {
        console.error("Equipment creation error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to add equipment.",
            error: error.message || error.code || String(error)
        });
    }
});

// PUT: Update equipment
router.put("/:id", async (req, res) => {
    const equipmentId = Number(req.params.id);

    if (!validId(equipmentId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid equipment ID."
        });
    }

    const equipment = validateEquipment(req.body || {});

    if (equipment.error) {
        return res.status(400).json({
            success: false,
            message: equipment.error
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [existingRows] = await connection.query(
            `SELECT equipment_id, total_quantity, available_quantity
             FROM equipment
             WHERE equipment_id = ?
             FOR UPDATE`,
            [equipmentId]
        );

        if (existingRows.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Equipment not found."
            });
        }

        const existing = existingRows[0];
        let availableQuantity = Number(existing.available_quantity);

        if (equipment.totalQuantity !== Number(existing.total_quantity)) {
            const references = await countReferences(connection, equipmentId);

            if (references > 0) {
                await connection.rollback();
                transactionStarted = false;

                return res.status(409).json({
                    success: false,
                    message: "Total quantity cannot be changed because this equipment is already used in requirements, allocations or bookings."
                });
            }

            availableQuantity = equipment.totalQuantity;
        }

        await connection.query(
            `UPDATE equipment
             SET equipment_name = ?,
                 category = ?,
                 total_quantity = ?,
                 available_quantity = ?,
                 rental_cost = ?,
                 condition_status = ?
             WHERE equipment_id = ?`,
            [
                equipment.equipmentName,
                equipment.category,
                equipment.totalQuantity,
                availableQuantity,
                equipment.rentalCost,
                equipment.conditionStatus,
                equipmentId
            ]
        );

        await connection.commit();
        transactionStarted = false;

        return res.json({
            success: true,
            message: "Equipment updated successfully."
        });
    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback();
        }

        console.error("Equipment update error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update equipment.",
            error: error.message || error.code || String(error)
        });
    } finally {
        if (connection) connection.release();
    }
});

// DELETE: Delete equipment
router.delete("/:id", async (req, res) => {
    const equipmentId = Number(req.params.id);

    if (!validId(equipmentId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid equipment ID."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [existingRows] = await connection.query(
            `SELECT equipment_id
             FROM equipment
             WHERE equipment_id = ?
             FOR UPDATE`,
            [equipmentId]
        );

        if (existingRows.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Equipment not found."
            });
        }

        const references = await countReferences(connection, equipmentId);

        if (references > 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: "This equipment cannot be deleted because it is used in requirements, allocations or bookings."
            });
        }

        await connection.query(
            "DELETE FROM equipment WHERE equipment_id = ?",
            [equipmentId]
        );

        await connection.commit();
        transactionStarted = false;

        return res.json({
            success: true,
            message: "Equipment deleted successfully."
        });
    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback();
        }

        console.error("Equipment deletion error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete equipment.",
            error: error.message || error.code || String(error)
        });
    } finally {
        if (connection) connection.release();
    }
});

module.exports = router;